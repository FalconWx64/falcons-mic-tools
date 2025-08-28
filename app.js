/* ...existing code... */
const inputSelect = document.getElementById('inputSelect');
const outputSelect = document.getElementById('outputSelect');
const refreshBtn = document.getElementById('refreshInputs');
const startBtn = document.getElementById('start');
const stopBtn = document.getElementById('stop');
const muteBtn = document.getElementById('mute');
const gainSlider = document.getElementById('gain');
const gainVal = document.getElementById('gainVal');
const latencySelect = document.getElementById('latency');
const meterFill = document.getElementById('meterFill');
const status = document.getElementById('status');
const monitorAudio = document.getElementById('monitor');
const testOutputBtn = document.getElementById('testOutput');

let audioCtx = null;
let mediaStream = null;
let sourceNode = null;
let gainNode = null;
let analyser = null;
let rafId = null;
let isMuted = false;

async function ensurePermissions() {
  try {
    await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    console.warn('Permission denied or no mic', e);
  }
}

async function listDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const inputs = devices.filter(d => d.kind === 'audioinput');
  const outputs = devices.filter(d => d.kind === 'audiooutput');

  const makeOptions = (list, select) => {
    const cur = select.value;
    select.innerHTML = '';
    list.forEach(d => {
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `${d.kind} ${select.length+1}`;
      select.appendChild(opt);
    });
    if (cur) select.value = cur;
  };

  makeOptions(inputs, inputSelect);
  makeOptions(outputs, outputSelect);
}

function updateStatus(text) {
  status.textContent = text;
}

function updateMeter() {
  if (!analyser) return;
  const data = new Uint8Array(analyser.fftSize / 2);
  analyser.getByteTimeDomainData(data);
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const v = (data[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / data.length);
  const pct = Math.min(1, rms * 3); // scale
  meterFill.style.width = `${Math.round(pct * 100)}%`;
  rafId = requestAnimationFrame(updateMeter);
}

async function startMonitoring() {
  stopMonitoring();

  const inputId = inputSelect.value || undefined;
  const latency = latencySelect.value;

  const constraints = {
    audio: {
      deviceId: inputId ? { exact: inputId } : undefined,
      latency: { ideal: latency },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    }
  };

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    console.warn('getUserMedia with constraints failed, retrying with simpler constraints', e);
    updateStatus('Retrying with simpler audio constraints...');
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      updateStatus('Using default audio device');
    } catch (err) {
      updateStatus('Error accessing microphone');
      console.error('getUserMedia failed:', err);
      return;
    }
  }

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  sourceNode = audioCtx.createMediaStreamSource(mediaStream);
  gainNode = audioCtx.createGain();
  gainNode.gain.value = parseFloat(gainSlider.value);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;

  sourceNode.connect(gainNode);
  gainNode.connect(analyser);
  // create a destination to capture and send to audio element so we can set output device
  const dest = audioCtx.createMediaStreamDestination();
  gainNode.connect(dest);

  monitorAudio.srcObject = dest.stream;
  monitorAudio.muted = false;
  isMuted = false;
  muteBtn.textContent = 'Mute';
  muteBtn.disabled = false;

  // Try to set sink id if supported
  const outId = outputSelect.value;
  if (typeof monitorAudio.setSinkId === 'function' && outId) {
    try {
      await monitorAudio.setSinkId(outId);
    } catch (e) {
      console.warn('setSinkId failed', e);
    }
  }

  updateStatus('Monitoring');
  stopBtn.disabled = false;
  startBtn.disabled = true;

  updateMeter();
}

function stopMonitoring() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (analyser) analyser = null;
  if (sourceNode) {
    try { sourceNode.disconnect(); } catch {}
    sourceNode = null;
  }
  if (gainNode) {
    try { gainNode.disconnect(); } catch {}
    gainNode = null;
  }
  if (audioCtx) {
    try { audioCtx.close(); } catch {}
    audioCtx = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  monitorAudio.srcObject = null;
  updateStatus('Stopped');
  stopBtn.disabled = true;
  startBtn.disabled = false;
  muteBtn.disabled = true;
  meterFill.style.width = '0%';
}

function toggleMute() {
  if (!gainNode && monitorAudio) {
    monitorAudio.muted = !monitorAudio.muted;
    muteBtn.textContent = monitorAudio.muted ? 'Unmute' : 'Mute';
    return;
  }
  isMuted = !isMuted;
  if (gainNode) gainNode.gain.value = isMuted ? 0 : parseFloat(gainSlider.value);
  muteBtn.textContent = isMuted ? 'Unmute' : 'Mute';
}

gainSlider.addEventListener('input', () => {
  const val = parseFloat(gainSlider.value);
  gainVal.textContent = val.toFixed(2);
  if (gainNode && !isMuted) gainNode.gain.value = val;
});

startBtn.addEventListener('click', startMonitoring);
stopBtn.addEventListener('click', stopMonitoring);
muteBtn.addEventListener('click', toggleMute);
refreshBtn.addEventListener('click', async () => { await listDevices(); updateStatus('Device list refreshed'); });

outputSelect.addEventListener('change', async () => {
  // try to set sink id on the audio element
  if (typeof monitorAudio.setSinkId === 'function') {
    try {
      await monitorAudio.setSinkId(outputSelect.value);
      updateStatus('Output changed');
    } catch (e) {
      updateStatus('Failed to set output device');
      console.warn(e);
    }
  } else {
    updateStatus('setSinkId not supported in this browser');
  }
});

// Play short test tone directly to chosen output (via audio element setSinkId)
testOutputBtn.addEventListener('click', async () => {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = 880;
  g.gain.value = 0.1;
  osc.connect(g);
  const dest = ctx.createMediaStreamDestination();
  g.connect(dest);
  monitorAudio.srcObject = dest.stream;
  try {
    if (typeof monitorAudio.setSinkId === 'function') {
      await monitorAudio.setSinkId(outputSelect.value);
    }
  } catch (e) {
    console.warn('test setSinkId failed', e);
  }
  osc.start();
  setTimeout(() => {
    osc.stop();
    ctx.close();
    monitorAudio.srcObject = null;
  }, 400);
});

// initialize
(async () => {
  await ensurePermissions();
  await listDevices();

  // keep device list updated when permissions change
  navigator.mediaDevices.addEventListener('devicechange', listDevices);
  updateStatus('Ready');
})();
// Synthetic input that exercises matching without a browser or external media.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const engine = { postMessage() {} };
vm.runInNewContext(fs.readFileSync(__dirname + '/engine.js', 'utf8'), engine);

const sampleRate = 44100;
const framesPerSecond = 400;
const toFrame = seconds => Math.round(seconds * framesPerSecond);
const mix = new Float32Array(5 * sampleRate);
const bass = [0.55, 1.30, 1.90, 2.75, 3.48, 4.12];
const upper = [0.84, 1.59, 1.90, 2.45, 3.14, 3.83, 4.45];
const sharedBeat = 1.90;
const halfPulseSamples = Math.round(0.075 * sampleRate);

function addPulses(frequency, centers, amplitudes) {
  for (const [index, time] of centers.entries()) {
    const center = Math.round(time * sampleRate);
    for (let offset = -halfPulseSamples; offset <= halfPulseSamples; offset++) {
      const envelope = 0.5 + 0.5 * Math.cos(Math.PI * offset / halfPulseSamples);
      const carrier = Math.cos(2 * Math.PI * frequency * offset / sampleRate);
      mix[center + offset] += amplitudes[index] * envelope * carrier;
    }
  }
}

// Use the same envelope in both tracks so rhythm shape alone cannot isolate them.
addPulses(55, bass, [0.37, 0.35, 0.30, 0.25, 0.40, 0.32]);
addPulses(205, upper, [0.50, 0.60, 0.54, 0.39, 0.63, 0.45, 0.55]);

const { spec } = engine.analyze(mix, sampleRate);

function verifyBand(name, sampleTime, loHz, hiHz, expectedTimes, otherTimes) {
  const pivot = toFrame(sampleTime);
  const halfWindow = toFrame(0.09);
  const peaks = engine.bandMatch(spec, pivot - halfWindow, pivot + halfWindow, pivot, loHz, hiHz);
  const selected = [];
  for (const peak of peaks) {
    if (peak.v >= 0.65 && peak.body >= 0.35 &&
        !selected.some(frame => Math.abs(frame - peak.i) < 32)) {
      selected.push(peak.i);
    }
  }
  selected.sort((a, b) => a - b);

  const description = `${name}, sample at ${sampleTime}s`;
  const detected = selected.map(frame => frame / framesPerSecond);
  const expectedFrames = expectedTimes.map(toFrame);
  const onlyOtherTrack = otherTimes.filter(time => !expectedTimes.includes(time));
  for (const time of onlyOtherTrack) {
    assert(!selected.some(frame => Math.abs(frame - toFrame(time)) <= 3),
      `${description}: picked up the other track at ${time}s`);
  }
  assert.equal(selected.length, expectedFrames.length,
    `${description}: detected ${detected.join(', ')}s`);
  for (const [index, frame] of expectedFrames.entries()) {
    assert(Math.abs(selected[index] - frame) <= 3,
      `${description}: expected ${expectedTimes[index]}s, detected ${detected[index]}s`);
  }
}

verifyBand('55 Hz', bass[0], 38, 77, bass, upper);
verifyBand('205 Hz', upper[0], 188, 226, upper, bass);
verifyBand('55 Hz', sharedBeat, 38, 77, bass, upper);
verifyBand('205 Hz', sharedBeat, 188, 226, upper, bass);
console.log('Both frequency bands recover their rhythms from solo and overlapping samples');

vm.runInNewContext(fs.readFileSync(__dirname+'/preview.js','utf8'),engine);
const tones = Float32Array.from(mix,(_,i)=>Math.sin(2*Math.PI*55*i/sampleRate)+Math.sin(2*Math.PI*205*i/sampleRate));
const track={sampleRate,numberOfChannels:1,getChannelData:()=>tones};
for(const [lo,hi,wanted,unwanted] of [[38,77,55,205],[188,226,205,55]]){
  const out=engine.isolate(track,1,1.4,lo,hi);
  const amp=f=>Math.abs(out.reduce((s,x,i)=>s+x*Math.sin(2*Math.PI*f*i/sampleRate),0)*2/out.length);
  assert(amp(wanted)>.8 && amp(unwanted)<.05);
  assert.equal(out.length,17640);
  assert(out[0]===0 && out[out.length-1]===0);
}
assert.throws(()=>engine.bandMatch(new Float32Array(3500).fill(1),10,90,32,65,105),/起伏/);
assert.throws(()=>engine.bandMatch(spec,10,90,32,65,70),/15 Hz/);
console.log('Band audition, edge fades and invalid selection checks passed');

// 48 kHz high-frequency (>300 Hz) + stereo anti-phase test
const sr48 = 48000;
const mix48 = new Float32Array(4 * sr48);
const midHits = [0.45, 1.15, 1.85, 2.55, 3.25];
const hiHits = [0.75, 1.45, 2.15, 2.85, 3.55];
const halfHigh = Math.round(0.035 * sr48);
function addHighPulses(freq, centers, amp) {
  for (const time of centers) {
    const c = Math.round(time * sr48);
    for (let o = -halfHigh; o <= halfHigh; o++) {
      const env = 0.5 + 0.5 * Math.cos(Math.PI * o / halfHigh);
      mix48[c + o] += amp * env * Math.cos(2 * Math.PI * freq * o / sr48);
    }
  }
}
addHighPulses(2400, midHits, 0.5);
addHighPulses(7600, hiHits, 0.5);
const inv48 = mix48.map(v => -v);
const { spec: spec48 } = engine.analyze([mix48, inv48], sr48);
assert.equal(spec48.bins, 72);
assert.equal(spec48.maxHz, 12000);

function pickBand(lo, hi, sampleTime) {
  const pivot = toFrame(sampleTime), hw = toFrame(0.05);
  const peaks = engine.bandMatch(spec48, pivot - hw, pivot + hw, pivot, lo, hi);
  const chosen = [];
  for (const pk of peaks) {
    if (pk.v >= 0.65 && pk.body >= 0.35 && !chosen.some(f => Math.abs(f - pk.i) < 32)) chosen.push(pk.i);
  }
  return chosen.sort((a, b) => a - b).map(f => f / framesPerSecond);
}
const foundMid = pickBand(1800, 3200, midHits[0]);
const foundHi = pickBand(6500, 9000, hiHits[0]);
assert.equal(foundMid.length, midHits.length, `2400 Hz anti-phase detected: ${foundMid}`);
assert.equal(foundHi.length, hiHits.length, `7600 Hz anti-phase detected: ${foundHi}`);
midHits.forEach((t, i) => assert(Math.abs(foundMid[i] - t) <= 0.01));
hiHits.forEach((t, i) => assert(Math.abs(foundHi[i] - t) <= 0.01));

const tones48 = Float32Array.from(mix48, (_, i) => Math.sin(2 * Math.PI * 2400 * i / sr48) + Math.sin(2 * Math.PI * 7600 * i / sr48));
const track48 = { sampleRate: sr48, numberOfChannels: 1, getChannelData: () => tones48 };
const iso48 = engine.isolate(track48, 0.5, 0.7, 1800, 3200);
const amp2400 = Math.abs(iso48.reduce((s, x, i) => s + x * Math.sin(2 * Math.PI * 2400 * i / sr48), 0) * 2 / iso48.length);
const amp7600 = Math.abs(iso48.reduce((s, x, i) => s + x * Math.sin(2 * Math.PI * 7600 * i / sr48), 0) * 2 / iso48.length);
assert(amp2400 > 0.8 && amp7600 < 0.05, `48 kHz isolate: amp2400=${amp2400}, amp7600=${amp7600}`);
console.log('48 kHz high-band, anti-phase stereo and bandpass audition passed');

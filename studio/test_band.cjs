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
  assert(out[0]===0 && out.at(-1)===0);
}
assert.throws(()=>engine.bandMatch(new Float32Array(3500).fill(1),10,90,32,65,105),/起伏/);
assert.throws(()=>engine.bandMatch(spec,10,90,32,65,70),/15 Hz/);
console.log('Band audition, edge fades and invalid selection checks passed');

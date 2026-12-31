/* صوتي — processing worker */
importScripts('./dsp.js');
self.onmessage = function (e) {
  var d = e.data || {};
  try {
    var r = self.SawtiDSP.process(new Float32Array(d.audio), d.sr, d.opts, function (stage, frac) {
      self.postMessage({ type: 'progress', stage: stage, frac: frac });
    });
    self.postMessage({ type: 'done', audio: r.audio, stats: r.stats }, [r.audio.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};

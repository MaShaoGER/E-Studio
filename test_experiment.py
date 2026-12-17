import unittest
import numpy as np
from experiment import clicks, detect

class AudioTests(unittest.TestCase):
    def test_click_positions(self):
        for sr in (44100,48000):
            positions=[0, sr//3, sr//3+round(.06*sr),sr-50]
            y=clicks(positions,sr,sr)
            self.assertEqual(len(y),sr)
            for i in positions:
                self.assertEqual(y[i],0)
                self.assertGreater(y[i+1],0)
            self.assertFalse(y[sr//2:sr-50].any())

    def test_silence(self):
        for sr in (44100,48000):
            events,_=detect(np.zeros(sr),sr,.2)
            self.assertTrue(all(len(ts)==0 for ts in events.values()))

    def test_sweeps_over_bass(self):
        for sr in (44100,48000):
            t=np.arange(sr*2)/sr
            y=.08*np.sin(2*np.pi*50*t)
            targets=[.2,.5,.66,1.3]
            for i,start in enumerate(targets):
                v=t-start
                y+=np.where((v>=0)&(v<.14),(.45 if i==1 else .8)*np.sin(2*np.pi*(215*v-600*v*v))*np.exp(-np.maximum(v,0)*10),0)
            events,_=detect(y,sr,.2)
            np.testing.assert_allclose(events['E'],targets,atol=.005)

// AudioWorklet module for the candlelit study sound (loaded by audio.js).
import { createVoice } from './sound.js';
import { registerVoice } from '../shared/voice-processor.js';

registerVoice('wa-candlelit-study', createVoice);

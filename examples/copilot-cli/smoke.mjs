import { smoke } from '../copilot-shared/smoke.mjs';

smoke(new URL('./worker.mjs', import.meta.url));

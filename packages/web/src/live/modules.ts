import { agentsLive } from '../stores/agents';
import { answersLive } from '../stores/answers';
import { artifactsLive } from '../stores/artifacts';
import { mapLive } from '../stores/map';
import { recipientLive } from '../stores/recipient';
import { sheetLive } from '../stores/sheet';
import { metricsLive } from '../stores/metrics';
import { orchestrationLive } from '../stores/orchestration';
import { tasksLive } from '../stores/tasks';
import { threadsLive } from '../stores/threads';
import { voiceLive } from '../stores/voice';
import type { LiveModuleFactory } from './registry';

/** Every store that follows the live stream: one line each. Loads run in this order. */
export const liveModules: readonly LiveModuleFactory[] = [agentsLive, threadsLive, artifactsLive, answersLive, mapLive, orchestrationLive, tasksLive, metricsLive, sheetLive, recipientLive, voiceLive];

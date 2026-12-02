/** The public surface of orchestration: what the rest of core and the composition root may use. */
export { createTaskService, type NewTask, type TaskService } from './task-service.js';
export { canMove, isFinal } from './task-transitions.js';

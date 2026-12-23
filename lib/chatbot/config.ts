// Política fija del chatbot. Solo se cambia mediante código revisado.
export const CHATBOT_POLICY = Object.freeze({
  memoryHours: 720,
  memoryMs: 720 * 60 * 60 * 1000,
  /** Tiempo máximo que el bot deja el control a una persona antes de retomarlo. */
  humanControlMs: 60 * 60 * 1000,
  textDebounceMs: 8000,
  mediaDebounceMs: 8000,
  maxBatchWaitMs: 12000,
  maxIncomingTextLength: 1500,
  simulatorMaxMessageLength: 500,
})

export const CHATBOT_LOG_PREFIX = 'chatbot'

import path from 'node:path'
import dotenv from 'dotenv'
import { processDueBatches } from '../lib/chatbot/worker'
import { purgeExpiredConversations } from '../lib/chatbot/purge'

// El worker local usa el mismo entorno que Next: .env.local y luego .env.
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true })
dotenv.config({ quiet: true })

const once = process.argv.includes('--once')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const PURGE_INTERVAL_MS = 10 * 60 * 1000
let lastPurgeAt = 0

async function runPurgeIfDue() {
  const nowMs = Date.now()
  if (nowMs - lastPurgeAt < PURGE_INTERVAL_MS) return
  lastPurgeAt = nowMs
  try {
    const purged = await purgeExpiredConversations(new Date(nowMs))
    if (purged.deletedConversations > 0) {
      console.log(`[chatbot-worker] conversaciones vencidas purgadas: ${purged.deletedConversations}`)
    }
  } catch (error) {
    console.error('[chatbot-worker] error en purga de conversaciones vencidas:', (error as Error).message)
  }
}

async function main() {
  await runPurgeIfDue()
  do {
    try {
      await runPurgeIfDue()
      const results = await processDueBatches()
      for (const result of results) {
        if (result.processed) console.log(`[chatbot-worker] ${result.status}`)
      }
    } catch (error) {
      console.error('[chatbot-worker] error:', (error as Error).message)
    }
    if (!once) await sleep(500)
  } while (!once)
}

void main()

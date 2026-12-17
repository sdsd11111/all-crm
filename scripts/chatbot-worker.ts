import path from 'node:path'
import dotenv from 'dotenv'
import { processDueBatches } from '../lib/chatbot/worker'

// El worker local usa el mismo entorno que Next: .env.local y luego .env.
dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true })
dotenv.config({ quiet: true })

const once = process.argv.includes('--once')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  do {
    try {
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

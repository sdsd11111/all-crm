export class ChatbotHttpError extends Error {
  status: number
  details?: string[]

  constructor(status: number, message: string, details?: string[]) {
    super(message)
    this.name = 'ChatbotHttpError'
    this.status = status
    this.details = details
  }
}

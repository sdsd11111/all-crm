import { NextResponse } from 'next/server'
import { ChatbotHttpError } from './errors'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export function chatbotJson(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: NO_STORE })
}

export function chatbotErrorResponse(error: unknown) {
  if (error instanceof ChatbotHttpError) {
    return chatbotJson(
      { success: false, error: error.message, ...(error.details ? { details: error.details } : {}) },
      error.status
    )
  }
  console.error('Error en API de chatbot:', error)
  return chatbotJson({ success: false, error: 'Error interno del módulo de chatbot' }, 500)
}

import Anthropic from '@anthropic-ai/sdk'
import { LIMITS } from '../shared/rules.ts'
import { NETWORKS, type Network, type Workspace } from '../shared/types.ts'
import { RuleError } from './db.ts'

export interface Idea { title: string; body: string; pillar: number }

const SYSTEM = `Ayudás a una persona a planear el contenido de sus redes. Escribís en español rioplatense, con voseo, de forma directa y concreta.
No inventes datos, clientes, cifras ni testimonios: si hace falta un dato que no tenés, dejá un espacio entre corchetes para que la persona lo complete.
Evitá las frases hechas de marketing y no abuses de emojis ni hashtags.`

const about = (w: Workspace) => `Marca o persona: ${w.name}\nDescripción, público y tono:\n${w.brief || '(sin completar)'}`

export class Assistant {
  private readonly client = new Anthropic({ timeout: 120_000, maxRetries: 1 })
  private readonly model: string

  constructor(model: string) {
    this.model = model
  }

  async ideas(w: Workspace, pillars: string[], recent: string[], count: number, request: string): Promise<Idea[]> {
    const data = await this.ask(
      `${about(w)}

Temas, numerados desde 0:
${pillars.map((p, i) => `${i}. ${p}`).join('\n') || '0. General'}

Ya planeado o publicado, para no repetir:
${recent.map((t) => `- ${t}`).join('\n') || '- (nada todavía)'}

${request ? `Pedido puntual: ${request}\n\n` : ''}Proponé ${count} ideas de posteo distintas entre sí y repartidas entre los temas. En "title" va la idea en una línea. En "body", un primer borrador del texto listo para editar.`,
      {
        type: 'object', additionalProperties: false, required: ['ideas'],
        properties: {
          ideas: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false, required: ['title', 'body', 'pillar'],
              properties: { title: { type: 'string' }, body: { type: 'string' }, pillar: { type: 'integer' } },
            },
          },
        },
      },
    )
    return (data.ideas as Idea[]).slice(0, count).map((i) => ({ title: i.title.slice(0, 200), body: i.body.slice(0, 5000), pillar: i.pillar }))
  }

  async adapt(w: Workspace, network: Network, text: string): Promise<string> {
    const limit = network === 'facebook' ? 1500 : LIMITS[network]
    const data = await this.ask(
      `${about(w)}

Adaptá este texto para ${NETWORKS[network].name}, con un máximo de ${limit} caracteres contando espacios. Mantené el sentido y los datos.

${text}`,
      { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } },
    )
    return String(data.text)
  }

  private async ask(content: string, schema: Record<string, unknown>): Promise<any> {
    let response
    try {
      response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16_000,
        system: SYSTEM,
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        // Si el modelo declina un pedido válido, la API prueba con otro.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [{ role: 'user', content }],
      })
    } catch (error) {
      if (error instanceof Anthropic.AuthenticationError) throw new RuleError('La clave de Claude no es válida.', 502)
      if (error instanceof Anthropic.RateLimitError) throw new RuleError('Claude pide esperar un momento. Probá de nuevo en un minuto.', 502)
      if (error instanceof Anthropic.APIError) {
        console.error('Claude', error.status, error.message)
        throw new RuleError('Claude no pudo responder. Probá de nuevo.', 502)
      }
      throw error
    }
    if (response.stop_reason !== 'end_turn') throw new RuleError('Claude no completó la respuesta. Probá con otro pedido.', 502)
    try {
      return JSON.parse(response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join(''))
    } catch {
      throw new RuleError('Claude respondió algo que no se entiende. Probá de nuevo.', 502)
    }
  }
}

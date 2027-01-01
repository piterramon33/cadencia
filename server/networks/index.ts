import type { Config } from '../config.ts'
import { facebook, instagram, metaConnector } from './meta.ts'
import type { Networks, Publisher } from './types.ts'
import { x, xConnector } from './x.ts'

export function realNetworks(config: Config): Networks {
  return {
    publishers: { instagram: instagram(), facebook: facebook(), x: x(config.x) },
    connectors: {
      ...(config.meta ? { meta: metaConnector(config.meta) } : {}),
      ...(config.x ? { x: xConnector(config.x) } : {}),
    },
  }
}

/** Para la demo pública: todo el recorrido es real salvo el envío. */
export function simulatedNetworks(): Networks {
  const publisher: Publisher = {
    canVerify: false,
    async publish(job) {
      job.commit()
      return { done: true, externalId: `simulado-${job.externalId}`, permalink: null }
    },
  }
  return { publishers: { instagram: publisher, facebook: publisher, x: publisher }, connectors: {} }
}

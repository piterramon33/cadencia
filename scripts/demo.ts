// Arranca la demo sin configurar nada: marca inventada y envíos simulados.
process.env.DEMO = '1'
process.env.DATA_DIR ??= 'data/demo'
await import('../server/index.ts')

export {}

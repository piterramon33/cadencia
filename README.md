# Cadencia

A content scheduler that organizes ideas, plans the week and publishes on its own to Instagram, Facebook and X. The interface is in Spanish (es-AR).

**Live demo:** https://cadencia.pedromramon.com (simulated publishing, no sign-up)

## Try it

Requires Node.js 24 or later. No accounts or API keys needed: the demo uses a made-up brand and simulates publishing.

```
npm install
npm run demo
```

Open http://localhost:3000.

## What it does

- **Weekly rhythm.** You define topics and fixed weekly slots. The calendar shows which slots are still empty, and one click spreads ready drafts across them by topic.
- **One post, several networks.** Shared text with optional per-account versions. Each network's limits are checked while you type and again on the server.
- **Automatic publishing.** Photos, carousels, reels, stories and video, depending on the network.
- **Claude, optional.** Suggests ideas based on your brand description and adapts text to each network. It never publishes anything.

## Never post twice

The hard part of a scheduler is the moment when the connection drops right after "publish". Retrying may duplicate the post; not retrying may lose it.

- Each delivery is claimed in an SQLite write transaction before anything is sent, so two processes cannot take the same one.
- Every external step is saved as it happens. After a crash, work resumes instead of starting over.
- When a network clearly rejects a request for a temporary reason, it is retried with increasing waits.
- When the outcome is unknown, Cadencia asks the network if it can (Instagram) and otherwise asks a person. It does not guess.

The tests in [`tests/engine.test.ts`](tests/engine.test.ts) cover these cases, including two engines running on the same database.

## Security

- Network tokens are encrypted with AES-256-GCM. The key lives only in the environment.
- Data belongs to a workspace, and tests check that one workspace cannot read or change another.
- OAuth uses single-use state tied to the user who started it, with PKCE for X.

## Stack

TypeScript run directly by Node.js, Hono, built-in SQLite, React and Vite. No external database or queue.

## Status

The network clients follow the official documentation and are tested against simulated responses. Publishing to real accounts requires registering your own Meta and X apps. TikTok and billing are not included.

## Docs (Spanish)

- [Connecting networks](docs/redes.md)
- [Deployment](docs/despliegue.md)
- [Design decisions](docs/decisiones.md)

## License

All rights reserved. You can read the code and run it locally; see [LICENSE](LICENSE).

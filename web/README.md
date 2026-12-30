# The web app of Dezent

React 19, Vite, Tailwind 4 and TanStack Router. It needs Node.js 22.12 or newer.

```bash
npm install
npm run dev        # http://localhost:5173, with the Dezent server on http://localhost:7400
npm run check      # types and lint
npm test           # the reader of a run's events on recorded runs, addresses and tables
npm run build      # plain files in dist/app, which the server hands out
```

While you work on it, Vite passes `/api` and `/auth` on to the server, and sends them with the server's own address as
`Origin`. `DEZENT_SERVER` names another server.

**Without a server**, [`tests/mock.ts`](tests/mock.ts) answers from the recorded runs:

```bash
node tests/mock.ts                                   # needs Node.js 24
DEZENT_SERVER=http://localhost:7411 npm run dev
```

## Where things are

| Folder | What is in it |
|---|---|
| `src/router.tsx` | The addresses, and who is let in |
| `src/shell` | The menu, the settings, and what stands beside a chat |
| `src/parts` | The pages and their parts, one file each |
| `src/ui` | The small pieces they are made of |
| `src/lib` | The server, the stream of a run, and the state; `src/lib/data` has the lists |

Which parts are shown follows from [`dezent.config.ts`](dezent.config.ts) and from what the server says it can do
(`GET /api/capabilities`). Events of a run are named `keystone.*`: that is the protocol of the engine, not a leftover.

## The look

Cool greys, and one blue for what can be done or goes on now. Amber and red stand only where something needs a person.
The colours are at the top of [`src/style.css`](src/style.css), for light and dark.

Each agent has a signature: four bars whose lengths come from its name ([`src/lib/signature.ts`](src/lib/signature.ts)).
The bars move only while it works, and the coloured one turns amber when it waits for somebody. The mark of Dezent is
drawn the same way.

The typeface is [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk), under the SIL Open Font License.

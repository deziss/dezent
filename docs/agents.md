# Ready-made agents

Under **Agents → New agent** there are 33 agents for common roles. Each has instructions, the tools it needs, skills that
fit, example questions and a small suite of tests. All of it can be changed.

| Group | Agents |
|---|---|
| Build | Solution architect, Web developer, UI designer, Backend developer, AI engineer, Agent builder, RAG engineer, Forward deployed engineer, Tester, QA lead |
| Operate | DevOps engineer, Kubernetes and GitOps engineer, Incident responder, MLOps engineer, LLM serving engineer, File organizer |
| Data | Data analyst, Data engineer, Data scientist |
| Business | Business analyst, Sales, Product manager, Growth marketer, Customer support writer, Pricing and launch planner |
| Creative | Product video maker, SaaS ads creator, Graphic designer, Scriptwriter, Narrator, Screenplay writer, Music composer |

The teams that watch servers, backups and jobs are on the same page; [Connect your apps](apps.md#ready-made-agents) tells
about them.

## Add one

- **Add** saves the agent with its tests, and adds the ready-made skills it names to the team's.
- **Change first** opens it in the editor. Nothing is saved until you save it.
- **Make a copy**, on an agent's own page, makes a variant under a new name and leaves the first as it is.

Each line says what the agent gets. An agent can use one app: it takes the first one of its list that is connected and
has accepted tools. Without an app it works from what you tell it. `web_search` is given to those it helps when
[search](search.md) is on. An agent that was added before you connected an app or switched search on doesn't get it by
itself: choose it on the agent's page.

## Tell them what you sell

Sales, marketing, support and video agents open the skill `our-product` for the facts about your product. It is a template
and is added switched off: fill in its blanks under **Skills**, then switch it on. With several products, make one such
skill for each (`our-product-invoices`, say) and choose it on the agents that work for that product.

## What the creative ones deliver

Scripts, storyboards, shot lists, lyrics, ad copy, and prompts to paste into a picture, video or music tool. Designers
also save mockups as HTML files, which open as a page in the chat: no script in them runs, and nothing is loaded from
outside. With a [media service](media.md) set up, they can also
make pictures, video and sound, and ask you each time.

## Figures

The data analyst may only state figures it looked up or calculated, and its answer is sent back otherwise. The other
agents may also write figures of their own, such as the timing of a scene or a size in a design. Check a figure from them
before you rely on it.

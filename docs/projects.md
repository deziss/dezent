# Projects

A project holds what several of your chats should know. It is yours alone: nobody else sees it in Dezent. Open **Projects**
in the menu.

| Part | What it does |
|---|---|
| Instructions | How its chats are answered, such as "short, with the figures first". A change counts from the next question on. They allow nothing: what asks for your yes still asks. Language and content are followed; the layout of an answer stays as Dezent sets it |
| Files | Every chat of the project can read them, with an agent that has the tool `read_attachment`. The assistant has it; an agent you made needs it among its tools |
| Memory | What its chats leave is remembered for the project. Chats outside never see it |
| Chats | Start one with "New chat here", or move one there from its menu ("Move to a project"). "No project" takes it out |

Over a chat stands the project it is in. "What it is about" is told to the agents with the
instructions.

Deleting a project deletes its instructions, files and memory. Its chats stay.

A person may have 50 projects with 50 files each. `binders:` in `studio/keystone.yaml` changes that, or switches projects
off when it is taken out. The engine calls a project a "binder": see its
[documentation](https://github.com/deziss/keystone-agents/blob/main/documentation/binders.md).

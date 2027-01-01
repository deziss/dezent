# Skills

A skill is a way of doing a kind of work: the steps, what the result should look like, and what makes it good. An agent
follows one whenever it fits the question. A skill is text, not code: it tells an agent what to do, and the agent
decides with your tools and apps.

There are two kinds, under **Skills** in the menu:

- **Team** skills belong to the team. Everybody can read them; builders (those who may change agents) write them, switch
  them on and off, and delete them. An agent is told of a team skill only while it is on. An agent names the skills it
  may use on its own page, and a name that is deleted is simply gone from there: the agent goes on without it.
- **Yours** are your own. Your own chats use them. They are kept for you only.

A skill has a name (letters, digits and single hyphens, such as `weekly-stall-report`), a short description of what it
does and when to use it, and the text itself. When a team skill is changed by somebody else while you are writing, Dezent
shows their version beside yours and keeps what you typed.

## Ready-made skills

Builders see **Ready-made** in Team: twelve skills that come with Dezent, for incident reports, runbooks, release checks,
decision records, test plans, model releases and some work for products. Add one with a press. A template, such as
`our-product`, has blanks to fill in first, so it is added switched off.

## Import

Under **Import** you can give a skill in three ways: paste the text of a `SKILL.md`, pick one or more `.md` files, or give
a GitHub address (`https://github.com/owner/repo`, or a folder or `SKILL.md` inside it). Dezent reads it and shows each
skill in full. Nothing is added until you press Add.

A team skill that is imported is **added switched off**. Read it first. A skill is an instruction that agents follow,
and one that came from outside may tell an agent to do something you did not mean.

Scripts that came with a skill are **left out and never run**. Dezent lists the files it left out. If the text refers to
one of them, Dezent says so, because its steps may then not work.

From GitHub Dezent reads only `https` addresses on github.com and raw.githubusercontent.com, and only the files of the
skills it finds there: up to 20 skills, 256 KB a file, and 15 seconds in all. It follows no redirects, sends no
credentials, and keeps nothing.

### Why this is a risk

Skills are instructions, so a bad one can be as harmful as a bad prompt. In 2026 studies found malicious skills in public
registries ([arXiv:2602.06547](https://arxiv.org/html/2602.06547v1), "Do Not Mention This to the User"). Before you add a
skill from outside the team:

1. Read all of it, including any text that refers to other files.
2. Check that it asks only for what the task needs, and nothing about secrets, other apps or sending data out.
3. Add it switched off, and switch it on only for the agent that needs it.

## Limits

| | Team | Yours |
|---|---|---|
| Name | 1 to 64 letters, digits and single hyphens | up to 80 characters |
| Description | up to 1,024 characters | up to 300 characters |
| Text | up to 20,000 characters | up to 6,000 characters |

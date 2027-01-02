# Assistant, bots and what reaches you outside

## The assistant

**Assistant** in the menu is one chat that stays. Ask small things and it answers at once. Longer work goes on in a chat of
its own, and what came of it is told in the assistant's chat. Once you have opened it, it looks around by itself each
workday at 08:00 for the one thing you may have missed. That is a job like any other: pause or delete it under **Jobs**.

## Bots

A bot is your own: it has a job, one chat that stays, and a memory. Nobody else sees it. The **Agents** of the studio are for
the whole team, and builders make them.

- **New bot:** say who you need in your own words, with times if it should work by itself. Or take a ready-made one.
- **New group chat:** two to six bots. Name one and it answers alone; otherwise each answers in turn.
- **They ask each other.** "Ask the Researcher which host is cheapest, then write them two lines" works.
- A bot can use what the assistant can, or less. What needs your yes still does.

## How thorough

Beside the message box: **Quick** answers from one look, **Deep** checks from more than one side. With
[web search](search.md) on, **Deep research** under **+** looks into a question over several rounds. It shows you its
questions first, takes about three minutes, up to fifteen with a written report, and keeps only what stands in a page it has read.

Quick is faster with Qwen models, whose long thinking is switched off for it. It also makes more mistakes.

## Telegram

1. Write `/newbot` to `@BotFather` in Telegram and keep the token.
2. Put it in `.env` as `DEZENT_TELEGRAM_TOKEN=` and run `docker compose up -d`.
3. Each person links their account under **Settings > Accounts**.

Dezent fetches the messages itself, so this works on a laptop without a public address. Questions and answers go through
Telegram's servers. An action is approved with a button, never with words. What jobs report does not go to Telegram yet.

## Mail and calendar

Set the servers in `.env`: `DEZENT_MAIL_IMAP`, `DEZENT_MAIL_SMTP` and `DEZENT_CALENDAR_URL` (CalDAV, https). Then each person
connects their own account under **Settings > Accounts**, mostly with an app password. Passwords are sealed with
`DEZENT_SECRET_KEY`. Agents read and write drafts. **Only you can send.** Without an SMTP server mail is only read.

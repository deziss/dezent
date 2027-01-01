# Videos watched in the browser

A person gives a link to a video on a web page, or an agent does it with `watch_video`. A browser of the server plays the
video in real time, records its picture and sound, and the recording goes into the person's library, where it is read like
any other video ([library](library.md)). The person can sign in to a site by hand first.

> **What was tried.** A test page with an H.264 video, served on a machine of the author's own, was played through a
> browser that stands ready, and its recording came into the library and was read with a stand-in model. Nothing of a real
> site was tried, and nothing signed in to one. See the last section.

Not done, and never: getting round copy protection, captchas or blocks; hiding that it is a program; downloading a video
behind a site's back. Agents never see a password.

## Turn it on

Watching is off unless `.env` says so:

```
DEZENT_BROWSER=ready
DEZENT_BROWSERS=2                       # how many play at once; compose.browser.yaml starts two
COMPOSE_FILE=compose.yaml:compose.browser.yaml
```

`docker compose up -d` then starts the two browsers beside Dezent, from `ghcr.io/deziss/dezent-browser`. Dezent gets no
rights on Docker: the containers are started by compose, and Dezent takes one for a person and gives it back. Pull a newer
image with `docker compose pull`. For more browsers than two, generate the file again with the pinned keystone package
(`keystone computer compose --places N`) and set `DEZENT_BROWSERS` to the same number.

| Line | Does | Empty means |
|---|---|---|
| `DEZENT_BROWSER` | `ready` turns watching on | off: nothing of it is loaded |
| `DEZENT_BROWSERS` | how many videos play at once | 2 |
| `DEZENT_BROWSER_NETWORKS` | private networks the browsers may reach, such as a site of your own (`10.2.0.0/16`) | only public addresses |
| `DEZENT_BROWSER_FOLDER` | where this server sees the folders of the browsers | `/run/computers`, which the compose file uses |

Turning it on adds to the studio the browser for `watch_video` and the computer's live screen, and nothing else: no agent
gets the engine's browsing, terminal or desktop tools.

## What a person does

On the **Watch** page: a link box (one link a line), the minutes (1 to 30, 10 by default), and "Keep the recording". The
list shows each watch with its state, a Stop button for a running one, and a link to the library item. Sites that were
agreed to are listed, and each can be taken back. "Sign in to a site" opens the page in the browser, for the person to
sign in; "Done, give it back" gives it back. "Forget my sign-ins" forgets what the browser keeps.

The browser is one per person for all their chats, so a sign-in made by hand is there when a video plays.

**Before the first yes for a site, and before the first sign-in, Dezent says it plainly:** YouTube's, Instagram's and other
sites' terms may forbid automated use, an account can be blocked, and that risk is the person's. Dezent keeps the sign-in
sealed on the server.

## The queue

- One watch at a time for each person, in the order asked, with a random pause of 8 to 20 seconds after each.
- At most `DEZENT_BROWSERS` at once, across all people.
- While a person has their browser in hand, their watches wait.
- A link the library holds already gives that item and plays nothing, unless `again` is set.
- A restart fails what was playing, since its browser went with it; what was waiting goes on.

## The recording

The browser writes WebM without a length, which the library refuses. So the recording is copied into a WebM of its own
with ffmpeg, `-c copy` (no re-encoding), and then saved. Its name is the site and the date: the page's title is not taken,
since the engine does not give it. Its source address is the link.

With "Keep the recording" off, the file is deleted once the library has read it. The item stays, with its details, its
summary and its thumbnail; its file is gone (`file` is `null`), it can't be read again (`again` is refused with a reason),
and search, export and opening it still work. A recording that could not be read keeps its file, so it can be read again.

## The API

| Route | Does |
|---|---|
| `GET /api/watch` | `{on, sites, watches (newest 50), most_minutes}`; `{"on": false}` while it is off |
| `POST /api/watch` `{urls, minutes, keep, sure, again}` | queues the links: 202 with the watches. 400 for what is no public http(s) address. 409 `watch.site` with `detail.sites` when a site is not agreed to; 409 `watch.many` above 20 links without `sure` |
| `POST /api/watch/sites` `{site}` | agrees to a site. The site is its host, such as `youtube.com`; `www.` and `m.` are the same site |
| `DELETE /api/watch/sites/{site}` | takes the agreement back |
| `POST /api/watch/{id}/stop` | waiting: taken out. Playing: what is there is kept and read |
| `DELETE /api/watch/{id}` | removes a watch that has ended |
| `DELETE /api/watch/sign-ins` | forgets the sign-ins kept for the person |

A person sees only their own watches: another person's id answers 404.

## The agent's tool

`watch_video(urls, minutes=10)`. It asks the person, in their chat, before anything is watched: once for each site not
agreed to, and once above 20 links. It never runs in a run that nobody waits on. One link: it waits until the video is in
the library, and answers as `open_library_item` does. Several: it says they are queued. The page's own text is data, and
fenced as the library's is.

## What is not tried

- Signed-in sites: a sign-in made by hand on a site was not tried with a real account.
- Real sites: no video of a real site was watched. The test page is a file on a machine of the author's own.
- The live screen and the hand-over of the browser: see the note on the engine's capabilities in the release notes of the
  build; they need an engine change before they work here.
- More than two browsers in the compose file, and more than one server sharing the browsers.
- A Stop pressed in the moment between a watch's start and its browser's first request is not seen: that video plays to its
  end, and is kept.

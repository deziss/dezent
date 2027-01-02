# Pictures and videos in the library

Each person can keep screenshots and saved videos in a library. Dezent reads what is in them, the picture and the
sound, into the database, and people and agents search it: by words always, and by meaning when an embedding model is
set.

> **What was tried.** Real models read pictures and short videos made for the test, with English and Hindi text and speech
> (a computer's voice). English words inside Hindi speech were sometimes misheard. A model can misread: for a price or a date that matters, open the
> item and look.

## Turn it on

The library is on as soon as Dezent runs. What is read depends on the models in `.env`:

| Line | Does | Empty means |
|---|---|---|
| `DEZENT_MODEL_BASE_URL`, `DEZENT_MODEL_API_KEY` | the model server, the same one the agents use | the usual |
| `DEZENT_VISION_MODEL` | reads pictures and video frames | the main model |
| `DEZENT_HEARING_MODEL` | reads the sound of a video (Qwen3-ASR) | the sound is not read, and the item says so (status `partly`) |
| `DEZENT_EMBEDDING_MODEL` | makes vectors, so a search finds meaning as well as words (bge-m3) | search by words only |
| `DEZENT_MODEL_RPM` | the requests a minute the key may send | no limit |
| `DEZENT_LIBRARY_QUOTA_GB` | what each person may keep | 20 |

The vision, hearing and embedding models sit on the same server and key as the agents. They share the agents' queue and
the one requests-a-minute limit; there is no second limit for the library.

The library needs `ffmpeg` and `ffprobe`. The Dockerfile installs them.

## What is accepted

- Pictures: JPEG, PNG, WebP, up to 30 MB and 50 megapixels.
- Videos: MP4, MOV, WebM, up to 500 MB and 30 minutes.
- Decided by the file's first bytes and by ffprobe, never by its name. A text file or a playlist that calls itself a
  video is refused before any tool reads it. A picture with a video's name is a picture.
- The same file from the same person is kept once. Sending it again returns the item that is there.

## How a file is read

- Pictures are turned upright and made at most 2048 pixels on the long side, without their metadata. A screenshot more
  than three times as high as wide is cut into overlapping parts, at most 12.
- Videos: a frame at each change of scene, and one where something new stands in the same scene, such as the next slide
  or caption: after 1.5 seconds at the soonest, or every 3 seconds while the picture moves. Near-equal frames are left
  out. At most 60; changes of scene come first. Text shown for a shorter time can be missed.
  Frames reach the model four at a time, each with its second. A still picture gives no new frame, so a 10-second gap
  in it has no frame.
- Sound: mono 16 kHz, in pieces of up to 30 seconds, cut at a quiet place; silent pieces are not sent. Each piece keeps
  its start second.
- The model answers in one fixed shape: title, kind, summary, visible text, links, names, products with price as
  written, places, dates as written, steps, tags and language. Unreadable text is `[unreadable]`. An answer that is not
  that shape is asked for once more; twice, that part is skipped and the item is `partly`.
- For a video, and for a picture in several parts, one last request makes the whole from the readings and the speech.
  Each detail keeps its second. A single reading is the whole, and costs no request more.
- What is in a picture or a video is data: the prompts say so, and what agents get is fenced as text from outside.

## Queue and statuses

Items wait in the database. Two are read at a time per server, and `FOR UPDATE SKIP LOCKED` keeps two servers from
taking the same one. A step is stored as soon as it is done, so after a restart, or when another server takes the item
over, no step is paid for twice. A failure that may pass (the server, a rate limit) is tried again after 20 seconds
times the try, three tries in all; then the item is `failed` with the reason. A file that can't be read fails at once.

Statuses: `waiting`, `reading`, `done`, `partly` (read, but some part or the sound is missing, and `problem` says which),
`failed`.

`again` reads an item once more: a `failed` one keeps what was read, a `done` or `partly` one is read from the start.

## Search

With a query, words are matched with PostgreSQL's full-text search (no stemming, the `simple` dictionary). With an
embedding model, each piece also gets a vector, and a question is matched by meaning too, at a cosine similarity of at
least 0.5. Vectors are compared in the server with numpy, for the person's own pieces only. That is fine for a few
thousand items; it is not an index, and there is no pgvector (it is not in the database image).

The `score` of a piece is 0 to 1 and relative: a word match scores from 0.5 up; a meaning match scores its similarity.

## Folders on a computer

A folder of pictures and videos on a person's computer can be taken into their library, without uploading each file.
The computer runs `dezent-files` (docs/files.md) and its folder must have the switch on there: **pictures and videos**,
off by default. Without the switch nothing is listed or sent.

- **Adding.** In Media, under "From your computer", choose the Files app and a folder. Dezent first says how many
  pictures and videos the folder has (videos count, and their model requests depend on their length), and takes
  nothing until the person says yes. Only people who may connect apps (`server.mcp_editors`) can add a folder.
- **Looking.** A source that is on is looked at every five minutes, and "Look now" asks sooner. Each look asks the
  computer for what came since the source's last file, and takes the files one after another through the same checks
  and quota as an upload. The position moves after each file, so a restart takes nothing twice. A file that is still
  being written is left for the next look; a file that is refused (not a picture or video, too big) is counted, with
  the last reason, and not asked for again.
- **Whose.** A source belongs to the person who added it, and its items go to that person's library only. Removing a
  source leaves its items in the library, with where they came from (`source` is `computer`).
- **The address and the key** are the connected app's, as Dezent keeps them. They are not shown on the page and not
  written to a log. Calls go to the computer's own address and do not follow redirects.
- **Stops.** A computer that is off or not reachable is tried again later and says so quietly. A full library switches
  the source off with the reason. A key the computer refuses, or a folder whose switch was turned off, is said in
  the source's problem, and the source stays on until it is fixed.
- A file that is moved into the folder is taken too, whatever its date. One that changes is taken again as a new item.

## The API, under `/api/library`

| | |
|---|---|
| `POST /items?name=` | the raw file in the body; 201 when new, 200 with the item that is there |
| `GET /items?q=&kind=&status=&tag=&cursor=&limit=` | `{items, next, counts, bytes, most_bytes, models}`; with `q` each item has `found` |
| `GET /items/{id}` | the item with `details` and `pieces` |
| `GET /items/{id}/file`, `/items/{id}/thumb` | the file (ranges, sandboxed) and a small JPEG |
| `POST /items/{id}/again`, `DELETE /items/{id}` | read again; remove |
| `DELETE /items` with `{"confirm": "delete all"}` | remove the whole library |
| `GET /export?format=json\|csv` | the library; CSV cells that start with a formula are made text |
| `POST /estimate` `{pictures, videos: [seconds, …]}` | `{requests}`, the worst case for the model calls |

Everything is for the person who is signed in. Another person's id answers exactly like an unknown one (404).
`most_bytes` is the quota in bytes.

## The page: Library → Media

The page is at `/library/media`, as the "Media" tab of the Library section beside Files, Notes, To-dos and Projects.
An item opens at `/library/media/<id>`; `?at=12` opens a video at its twelfth second. That is the address an agent
cites, and it opens the page in the app.

- **Adding.** Drop files on the page, or choose files or a folder. Files that are neither a picture nor a video are
  left out and counted. When more than 20 are chosen, a window first says how many there are, their size, the video
  lengths (read in the browser; a video whose length the browser can't read counts as 30 minutes) and the most model
  requests they can cost. Nothing is sent before a yes. Two files go up at a time; each has its own progress and cancel.
  A refusal shows the server's reason; a file that is there already says so.
- **Leaving.** Leaving the media page while files are still going up asks first; closing the tab warns too.
- **The list.** Each item shows its thumbnail, its name or title, a video's length and its state: waiting, reading
  with a per cent, read, partly read (the problem says what is missing) or failed (the reason, and "Read again").
  The list is read again by itself only while something is waiting or being read.
- **Search and filters** are in the address: `?q=`, `?kind=picture|video`, `?status=`, `?tag=`. A search shows the
  matching text of each item, and for a video the second it is at. More items load with "Show more".
- **The item.** The picture, or the video with its player at the second asked for (it does not start by itself); the
  summary; the details, with empty groups left out; links shown as text with a copy button, never as links, since they
  come from outside; the list of what was seen and said, by time, where a time moves the video there. "Ask about this"
  opens a new chat with the item's name and address written in, for the person to finish. "Read again" and "Delete"
  are on the item; delete asks first.
- **Export and delete all** are on the page: JSON or CSV of the whole library, and delete everything after a question.
- **Not set up** is said on the page: no hearing model (sound is not read) and no embedding model (search by words only).

Not done on the page yet: a single item's export (the export is the whole library), browser sources,
and a status filter while searching (the server ignores the state with a search; the page filters the loaded results).

## For agents

Two tools, for the person who asks and never in a run that nobody waits on: `search_library(query, kind?, tag?)` and
`open_library_item(id)`. Each result is held with its item's name, its second and its address, `/library/media/<id>?at=12`,
which is the source to cite. The preset "Library researcher" uses them.

## Limits and what is not done

- Browser sources are not here yet. Items come from uploads and from folders on a computer.
- Frames are sampled at two per second, so a cut shorter than half a second can be missed.
- Video over 30 minutes and pictures over 50 megapixels are refused, not cut.
- Answers and readings come from the models; they can be wrong. Check the figures that matter against the file.

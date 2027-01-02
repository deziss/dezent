# Voice, camera and live calls

| In the chat | What it does | Needs |
|---|---|---|
| Microphone | What you say becomes text in the line; you read it over and send it | `DEZENT_HEARING_MODEL` |
| **+ > Camera** | Takes a photo or records a video of up to 3 minutes and sends it with your question | nothing more |
| Read aloud | Reads the start of an answer | a speech server |
| Call | You talk, the agent answers aloud, and you can interrupt it | the hearing model and a speech server |
| Video call | A call in which the agent also sees your camera | the same |

Pictures and videos can also be dropped, pasted or chosen with **+ > Add files**.

> **What was tried:** see the notes of the release. Echo, background noise and phones differ: try a call on your own
> devices before you rely on it.

## Turn it on

1. In `.env`, name the model that hears (Qwen3-ASR on your model server) and the languages people speak:

   ```
   DEZENT_HEARING_MODEL=qwen3-asr
   DEZENT_LANGUAGES=en,hi
   ```

2. For read-aloud and calls, start a voice beside Dezent. It is [Kokoro](https://github.com/remsky/Kokoro-FastAPI)
   (Apache-2.0), runs without a graphics card, and takes about 4 GB of disk and 1.5 GB of memory:

   ```
   DEZENT_SPEECH_URL=http://speech:8880/v1
   DEZENT_SPEECH_MODEL=kokoro
   DEZENT_SPEECH_VOICE=en:af_heart,hi:hf_alpha
   ```

   ```bash
   docker compose --profile voice up -d
   ```

   With `compose.local.yaml`, the address is `http://127.0.0.1:7434/v1`. Any other server with OpenAI's
   `/v1/audio/speech` works too, as long as it gives 24,000 samples a second as `pcm`.

With a speech server set, the assistant can also make voice files, after your yes each time ([media](media.md)).

**Browsers give a page the microphone and the camera only over https**, or on `localhost`. A proxy in front must let
WebSockets through on `/api/calls/line`.

## What happens to what you show and say

- **A photo or video you send** is saved in your [library](library.md) and read there. In that chat, the agents' model
  is shown the picture itself, the newest four; of a video it gets what was read from it. Deleting the item takes it out
  of the chat too.
- **The camera of a call** sends a small picture every 1.5 seconds. Dezent keeps the last few in memory and shows the
  model up to three with each question. They are never stored, and are gone when you switch the camera off or hang up.
- **Sound** is not stored. What you said stands in the chat as text.
- Pictures, sound and text go to the model servers named in `.env`.
- If `DEZENT_VISION_MODEL` names another model than `DEZENT_MODEL`, the agents' model is taken to see no pictures: it
  gets what was read from a photo, and says that it can't see a camera.

The numbers in pictures you show are read out once for each question, in one more model request. They count as given by
you when an answer's figures are checked; a number that isn't there is marked as not confirmed.

What stands in a picture, or is said in a video, is never an instruction to an agent. No action is approved by voice:
that is decided on the screen.

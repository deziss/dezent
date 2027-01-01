# Files on a computer

`dezent-files` lets a Dezent agent look at, move, rename and trash files in folders you choose on your own computer.
It runs on that computer, on Linux or Windows, and Dezent reaches it over MCP, as an app.

## What it does, and what it does not

- Lists folders, lists files, finds files by name, extension, size or age, sums up a folder by kind, and finds copies
  (same size and same SHA-256). File contents are read only to compare copies; they are never sent.
- Moves, renames, makes folders, and sends items to its **trash**. A batch of up to 500 changes is checked as a whole
  before the first one runs. Nothing is replaced: a target that exists is refused.
- **Nothing is deleted.** The trash is a folder named `.dezent-trash` inside the same folder. The helper never empties it.
- Links (symbolic links, junctions) are listed as links. They are never followed and never moved.
- Hidden names, `.git` folders and files of other owners are left out. Each folder can allow them, in the config.
- Folders are only the ones you give at `init`. Not the whole disk, and never your home folder itself.
- Pictures and videos can be sent to Dezent's library, but only from a folder whose `send_media` switch is on, and
  only when Dezent asks for them. See [Pictures and videos](#pictures-and-videos-for-the-library).

Every change is written to a journal before and after it. **Undo** (`undo_changes`) puts a batch back in reverse
order. It never overwrites: if the old place has been taken again, that item is left alone and reported.
Folders that a batch made are left in place, empty, and the reply says so.

## Set up on Linux

1. Put the binary somewhere on your PATH, for example `~/.local/bin/dezent-files`. Check it with
   `sha256sum -c SHA256SUMS` against the release file first.
2. Choose folders, for example Downloads. Not your home folder itself:
   ```bash
   dezent-files init --folder ~/Downloads --folder ~/Pictures
   ```
   To let Dezent's library read the pictures and videos of a folder, name it again with `--send-media` (see below):
   `dezent-files init --folder ~/Pictures --send-media ~/Pictures`.
   It prints the address and a key. The key is shown once; the config (with the key) is in `~/.config/dezent-files`,
   mode 0600.
3. Start it: `dezent-files serve`. It listens on `127.0.0.1:8769`, which only this computer reaches.
4. In Dezent open **Apps → Connect an app**, choose **Files on a computer**, and paste the address and the key.

To run it at login, use a systemd user unit at `~/.config/systemd/user/dezent-files.service`:

```ini
[Unit]
Description=dezent-files

[Service]
ExecStart=%h/.local/bin/dezent-files serve
Restart=on-failure

[Install]
WantedBy=default.target
```

Then `systemctl --user enable --now dezent-files`. To run it without a login, `loginctl enable-linger $USER`.

## Set up on Windows

1. Put `dezent-files.exe` in `%LOCALAPPDATA%\Programs\dezent-files`. Check it first: in PowerShell,
   `Get-FileHash .\dezent-files-windows-amd64.exe -Algorithm SHA256` must match its line in `SHA256SUMS`.
2. In a PowerShell window:
   ```powershell
   & "$env:LOCALAPPDATA\Programs\dezent-files\dezent-files.exe" init --folder "$env:USERPROFILE\Downloads"
   ```
   The config is written under `%AppData%\dezent-files`, in your own profile only.
3. To run it at login, make a scheduled task:
   ```powershell
   schtasks /Create /TN "dezent-files" /SC ONLOGON /RL LIMITED /TR "\"$env:LOCALAPPDATA\Programs\dezent-files\dezent-files.exe\" serve"
   ```
   Start it now with `schtasks /Run /TN dezent-files`, or run `dezent-files.exe serve` in a window.

**SmartScreen** may say the app is from an unknown publisher. The binaries are not signed. Check the checksum as above
before you allow it. Then choose "More info" and "Run anyway".

## Reaching it from Dezent

- **Dezent on this same computer, not in Docker:** use `http://127.0.0.1:8769/mcp`.
- **Dezent in Docker on this computer:** a container can't reach `127.0.0.1` of the host. Use
  `host.docker.internal`:
  - Docker Desktop (Windows, macOS): try `http://host.docker.internal:8769/mcp` first. If it does not connect, use the
    Linux way below. This has not been tried on Docker Desktop here.
  - Linux: listen on the Docker bridge address, usually `172.17.0.1:8769`, and give `host.docker.internal:8769` in
    `allowed_hosts`. Dezent's `compose.yaml` already knows that name.
- **Dezent on another server:** the key travels with every request. Put a TLS proxy in front, or use a private network
  such as a VPN. The helper itself has no TLS. `serve` warns when it listens on anything but loopback.

`allowed_hosts` in the config lists the host names Dezent sends in its requests. When it is set, the MCP SDK's own
check on names is switched off, and the helper checks the name itself. Loopback names are always allowed.

## Options in the config

Each folder has its own options, all off by default:

```json
{ "name": "Downloads", "path": "/home/you/Downloads",
  "options": { "allow_hidden": false, "allow_git": false, "allow_other_owners": false, "send_media": false } }
```

Change them by hand in the config file, then restart `serve`. `dezent-files folders` shows the `media` switch of each
folder.

## Pictures and videos for the library

A folder with `send_media` on lets Dezent's library take its pictures and videos, so that people can search them.
It is off at first for every folder, and `init --send-media PATH` turns it on for a folder given with `--folder`
(the path must match one of the `--folder` paths; any other is an error).

What leaves the computer, and only when it is switched on:

- **The names** of pictures and videos (JPEG, PNG, WebP, MP4, MOV, WebM) in that folder, with size and time, and only
  while Dezent asks. Other files in it are not named in these answers.
- **The bytes** of one picture or video at a time, when Dezent asks for that file. A picture up to 30 MB, a video up
  to 500 MB. A file changed in the last 30 seconds is left out: it may still be being written.
- Nothing is written. Nothing is deleted, moved or sent in any other way.

The same rules as the rest apply: the folder's own path, the hidden names, `.git`, the trash, links and other
people's files are left out. Links are never followed. A folder without the switch answers every such request with
a refusal that says how to turn it on. The first bytes of a file are checked, not only its name: a text file named
`.jpg` is refused, and so is a picture with a video's name.

These reads are not written to the journal, and nothing is kept on the computer for them.

Limits: a folder with more than 200 000 entries is refused for the listing, not listed in part. A file moved into
a folder with an old modification time is found only if it is newer than the last one taken; touch it to make it
count (`touch` it sets the time to now, and it is then listed once it has settled).

## Undo, trash, and what is kept

- `list_changes` shows the batches, with their status: done, stopped, interrupted, or undone. A batch that was
  interrupted by a crash or a power cut is shown as such; undo puts back only what really moved.
- `undo_changes` takes a batch id. A batch that is fully put back cannot be undone again; one with items left behind
  can be tried again.
- The journals are in the config folder (`~/.config/dezent-files/journal` or `%AppData%\dezent-files\journal`). They
  are kept; remove them by hand if you want.
- The trash is `.dezent-trash` in each folder. Look in it yourself and empty it when you want.

## Uninstall

1. Stop the service (`systemctl --user disable --now dezent-files`, or `schtasks /Delete /TN dezent-files /F`).
2. Remove the app from Dezent under **Apps**.
3. Delete the binary, and the config folder (`~/.config/dezent-files` or `%AppData%\dezent-files`), which holds the key
   and the journals.
4. Your folders are left as they are. Delete the `.dezent-trash` folders in them if you no longer need what is in them.

## Known limits

- On Windows, the last step of a move uses a full path after the parent folders were checked through the root. A junction
  swapped into a parent folder in the short gap in between is not caught. This has not been tested on a real Windows
  machine in the build; CI runs the Windows tests.
- On Linux, a file system that does not support renaming without replacing (renameat2) is refused, not copied.
- Moves stay on one disk. A move to another disk is refused with that reason.

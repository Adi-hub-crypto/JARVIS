# JARVIS

A day planner with an assistant you can talk to. It runs on your own computer, uses an open model you download yourself, and keeps your data in one folder next to the code.

You tell it your routine, your fixed hours and your goals. It builds a timed plan for each day. Then you change that plan by talking to it: "move training to six", "I'm off on Friday", "add my chemistry exam on the 18th". It makes the change, reads the result back, and gives you an Undo button.

![Home page with the current item, the rest of the day and upcoming dates](docs/home.png)

The screenshots show a made-up student called Sam.

## What you need

- [Node.js](https://nodejs.org) 20 or newer
- [Ollama](https://ollama.com/download), or another server that speaks the OpenAI chat format (LM Studio, llama.cpp, vLLM)
- Chrome, Safari or Edge
- About 8 GB of memory for the smallest model, 16 GB for a comfortable one

JARVIS has no npm packages to install. I built it on a Mac. Windows and Linux run the same Node code, but nobody has tested them yet, so open an issue if something breaks.

## Start it

1. Download this repo (green **Code** button, **Download ZIP**) and unzip it, or clone it.
2. Open a terminal in the folder and run:

```bash
npm start
```

Your browser opens http://127.0.0.1:7777 and JARVIS asks who you are.

You can skip the terminal after that: `JARVIS.command` on a Mac, `start.bat` on Windows, `sh start.sh` on Linux. If macOS refuses to open `JARVIS.command` from a downloaded ZIP, use `npm start`.

## First run

The setup screen has five steps and takes a few minutes.

1. **You:** name, what to call you, city for the weather, whether you study, work or do something else.
2. **Your day:** wake time, hours out of the house, training time, bedtime, which days you work.
3. **AI model:** it looks for Ollama, suggests a model that fits your memory, downloads it and tests it.
4. **Goals:** a few, with dates if you have them.
5. **Routine:** subjects or projects to give time to, training days, small habits.

You can edit all of it later. You can also skip the model and use JARVIS as a plain planner.

## Choosing a model

| Model | Download | Memory | Notes |
|---|---|---|---|
| `qwen3.5:4b` | 3 to 4 GB | 8 GB | Fine for short commands |
| `qwen3.5:9b` | about 7 GB | 16 GB | The one to try first |
| `gpt-oss:20b` | about 14 GB | 24 GB | Can't read pictures |
| `qwen3.5:27b` | 17 to 20 GB | 32 GB | Best of the four, slow without a good GPU |

Pick any other Ollama model in **Settings › AI model**. It has to support tool calling, because that is how JARVIS edits your plan. If the model can also read pictures, you can send it photos of timetables.

For a different server, choose **Another model server** in the same place and give it the address, the model name and a key if it needs one.

Small models make mistakes. JARVIS checks for the worst one: if a reply says it changed something and no tool ran, the server catches it and makes the model try again.

## The pages

![Today page with a timed plan](docs/today.png)

- **Home:** what's on now, what's left today, dates coming up.
- **Today:** the timed plan. Tap an item to move it, shorten it, skip it or ask why it's there. Reminders and tasks sit beside it.
- **Goals:** goals and projects, with milestones and the next step for each. When JARVIS spots progress in your email or files it suggests an update and waits for you to approve it.
- **Inbox:** email, plus summaries of the chats you picked.
- **Health:** training, breathing exercises, and recovery, sleep and strain if you wear a WHOOP.
- **School** (or **Dates**, if you don't study): exams, deadlines, holidays, classes, Canvas.
- **Files:** drop in PDFs, Word, Excel, PowerPoint, code or pictures up to 50 MB and ask about them.
- **Settings:** everything from setup, plus connections, memory and phone access.

Hold the mic button, or <kbd>⌘J</kbd> (<kbd>Ctrl+J</kbd> on Windows and Linux), and speak. <kbd>⌘K</kbd> opens the same thing for typing.

## Connections

All of these are optional, and all but the Mac ones read without writing. Each person creates their own logins, so no shared key ships with this repo.

| Source | What it adds | How to connect |
|---|---|---|
| Gmail and Google Drive | Email, recent documents | Make your own OAuth client in Google Cloud (type **Desktop app**). The Inbox page walks you through it |
| WHOOP | Recovery, sleep, strain | Make an app at developer.whoop.com and paste its ID and secret in Health |
| Strava | Workouts | Make an app at strava.com/settings/api, then Settings › Phone |
| Canvas | Assignments and due dates | Paste your Canvas address and an access token in School |
| Calendar, Reminders, Notes (Mac) | Events; your plan as ticked reminders; a routine kept in a note | Settings › This Mac, build the helper, switch on the parts you want |
| iMessage and WhatsApp (Mac) | Summaries of chats you choose | The same helper, plus Full Disk Access |
| Apple Health, Siri | Steps and sleep from your phone; "Hey Siri, Ask JARVIS" | Two Shortcuts, described in Settings |
| Weather | Today's forecast | Your city, through Open-Meteo. No key |
| Web lookup | Facts the model doesn't know | Wikipedia by default, or your own SearXNG address |

The Mac helper is a short Swift program in `mac/`. You compile it yourself with the Xcode command line tools, from Settings or by running `mac/build.sh`, and macOS asks before it can read anything.

### On your phone

Install [Tailscale](https://tailscale.com) on the computer and the phone, run `tailscale serve --bg 7777`, and set a PIN in **Settings › Phone**. Add the page to your home screen. The computer has to be awake.

## Where your data goes

Your plan, chats, tokens and files live in `data/`, readable only by your user account. Git ignores that folder. Delete it and JARVIS starts over as new.

With Ollama on the same machine, the model sees your data and nothing else does. A few things do leave the computer, and you can turn each one off or not connect it:

- your city's name and coordinates, to Open-Meteo
- search words, to Wikipedia or your SearXNG
- your own requests to Google, WHOOP, Strava or Canvas, if you connected them
- your voice, if you use the mic in Chrome, because Chrome sends speech to Google to turn it into text
- everything in a chat, if you point JARVIS at a model server on someone else's machine

The server answers only on 127.0.0.1. Phones come in through Tailscale and need the PIN.

Emails, chats and documents can carry instructions meant to trick a model. JARVIS treats that text as something to read. Once a reply has opened any of it, the web tools are locked for the rest of that reply, so private text can't be sent out inside a search. Messages and calls only go out when your own message asked for one and the contact is clear. Otherwise it shows you a confirm button.

## Settings from the command line

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `7777` | Where JARVIS listens |
| `JARVIS_DATA` | `./data` | Where it keeps your data |
| `JARVIS_AI` | `ollama` | `ollama` or `openai` (any compatible server) |
| `JARVIS_AI_URL` | `http://127.0.0.1:11434` | Model server address |
| `JARVIS_MODEL` | picked in setup | Model name |
| `JARVIS_AI_KEY` | none | Key, if the server needs one |
| `JARVIS_SEARXNG` | none | Your SearXNG address |
| `WHOOP_REDIRECT_URI` | `http://localhost:3000/callback` | Must match your WHOOP app |

Add `--no-open` to start without opening the browser. Two people on one computer can each run their own copy:

```bash
JARVIS_DATA=~/jarvis-sam PORT=7801 npm start
```

## How it fits together

```
server.js          web server, timers, API routes
lib/llm.js         talks to Ollama or an OpenAI-style server
lib/coach.js       builds each chat turn and checks the reply against what ran
lib/tools.js       the 26 tools the model can call
lib/appedit.js     applies changes and keeps the undo copies
lib/setup.js       turns the setup answers into a life, a routine and settings
lib/*.js           one file per source: gmail, whoop, strava, canvas, weather, mac, files
public/planner.js  builds a day; the page and the server share it
public/app.js      the pages
public/setup.js    first run and the model picker
mac/               the optional macOS helper
test/              tests, with a stand-in model server
```

To add a tool, put an entry in `lib/tools.js` with a description, a schema and a `run` function. To add a source, write a file in `lib/`, give it a timer in `server.js`, and store what it reads with `write()` from `lib/store.js`.

Run the tests with:

```bash
npm test
```

## If something goes wrong

- **"Ollama isn't running":** open the Ollama app, or run `ollama serve`.
- **Replies take a minute or more:** use a smaller model, or turn off thinking in Settings › AI model.
- **It answers but doesn't change anything:** the model may not support tools. Try one from the table.
- **Port 7777 is taken:** `PORT=7801 npm start`.
- **PDFs come out empty on Windows or Linux:** install Poppler, which provides `pdftotext`.
- **macOS stopped allowing the helper after a rebuild:** remove it in System Settings › Privacy & Security, then switch the feature on again.

## Licence

MIT. See [LICENSE](LICENSE).

The name comes from the assistant in the Iron Man films, which belongs to Marvel. This is a hobby project with no link to Marvel, Ollama, WHOOP, Google, Apple, Strava or Instructure.

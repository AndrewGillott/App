# Perfect Meal Match

A two-person swipe app to decide what to eat together. One person can create a room, another can join, and both can swipe through a large meal catalog with real-time sync.

## What's now "usable"

This version includes a built-in Node server so two people can connect from separate devices/browsers on the same hosted app URL (not limited to same-browser tabs).

## Features

- **Opening flow with room actions**: create a room code or join an existing room.
- **Nickname support** for both participants.
- **Pre-swipe mode selection**: pick **Meal In** (cook at home) or **Takeaway**.
- **Large option set**: 10,000+ generated meal options per mode.
- **Swipe UX + buttons** for yes/no voting.
- **Image per meal option** (generated visual meal image card).
- **Real-time room sync** through server events (presence, votes, matches).
- **Notifications/toasts** for likes and successful matches.
- **Recipe reveal for Meal In matches** with ingredients + step-by-step cooking instructions.

## Run locally

```bash
npm start
```

Then open `http://localhost:4173` on both devices and use the same room code.

## Deploy quickly

Any platform that can run Node.js works (Render, Railway, Fly.io, VPS, etc.).
Use:

- Start command: `npm start`
- Port: `4173` (or set `PORT` env var)

---
name: preview-game
description: Run a local, playable preview of the game with bots in the other seats, so that one person can try the UI alone. Use when asked to preview, demo, try out or manually test a change, a branch or several open PRs before merging, or to check a UI change in a real game.
---

# Preview the game with bots

A game needs five players. `bots.js`, next to this file, fills the other seats with bots that play at a pace a person can follow.

The bots pick at random. They propose random teams, approve 80% of teams, and pick random players for the Lady of the Lake and the Assassin's guess. Evil bots fail 60% of quests. They are for trying the UI. They do not check that the rules are right, so test rule changes with a script that asserts on the server's events.

## 1. Choose what to run

- **One branch:** use a checkout or worktree of that branch.
- **Several branches or PRs together:** make a new worktree under `.claude/worktrees/` on a new `local/preview-<name>` branch, and merge each branch into it. Never push that branch. Report any conflict you had to resolve, because the user will meet it when merging. A clean merge can still be broken, for example when two branches add a function with the same name, so check for that.

Run `npm ci` in the checkout if it has no `node_modules`.

## 2. Start it

Use a free port from 3200 up (`lsof -nP -iTCP:3200 -sTCP:LISTEN` prints nothing if it is free). Run both commands from the checkout, each as a background task:

```bash
PORT=3200 node index.js
```

```bash
node <path to this skill>/bots.js --port 3200
```

Use `--count` for a bigger game: 4 bots (the default) and one person make five players, and 9 bots make ten.

## 3. Check it before handing it over

Join in the built-in browser in your own tab, play until the change shows up, and check the console for errors. Then close the tab to free the seat. To play without clicking by hand, run this in the page after joining. It approves, succeeds and picks at random until the game ends:

```js
window.autoplay = setInterval(() => {
  if (/WINS!/.test($('.messages').text())) return clearInterval(window.autoplay);
  const button = $('#actionButtons button').filter((i, b) => /^(approve|succeed|confirm)/i.test($(b).text().trim()))[0];
  if (button) return button.click();
  const choices = $('#playerCircleContainer .clickable').not('.selected');
  if (choices.length) choices[Math.floor(Math.random() * choices.length)].click();
}, 700);
```

## 4. Hand it over

Give the user the link and tell them:

- what to try, for each change
- to enter a nickname, set the roles and click Assign Roles, which also starts a new game later
- to give every player a role, because the game lets you leave some out and a player without one can't be picked for the Lady of the Lake or by the Assassin
- to use a window at least 1200px wide, because the player circle and quest boxes cover the role dropdowns in a narrower one
- that refreshing the page during a game loses their role

## 5. Update or stop it

Restarting the server ends the game in progress, so first check whether a person is playing:

```bash
node <path to this skill>/bots.js --port 3200 --who
```

If someone is, start the new version on another port instead. If not, restart only the server, and the bots rejoin by themselves.

When the user is done, stop the server and bots you started, by task or process ID, and remove any preview worktree and `local/preview-*` branch you made.

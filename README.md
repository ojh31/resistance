
# Resistance - Avalon

A WIP implementation of the classic boardgame Resistance, also known as Avalon.

## How to use

```
$ npm start
```

And point your browser to `http://localhost:3000`. Optionally, specify
a port by supplying the `PORT` env variable.

## Features

- Multiple users can join a game by each entering a unique username
on website load.
- Users can type chat messages to the chat room.
- A notification is sent to all users when a user joins or leaves
the chatroom.
- During a game, a player who refreshes the page or loses their connection keeps their seat and role, and the game waits for them. Assigning roles again starts a new game without anyone who is still away.
- Dropdown lists are used to select the set of playable roles. On button press, these roles are randomly and privately distributed to the players.
- Roles on the same team can be chained with the "+" next to a dropdown, so that one player holds several roles, e.g. Morgana & Brute.
- Private role-dependent information is revealed to each player.
- The Agitator, an evil role, can secretly flip another player's quest vote once per game.
- Good and Evil Lancelot may secretly swap teams before missions 3, 4 and 5, when a Switch card is drawn.
- Optionally, the Lady of the Lake lets its holder learn whether another player is good or evil before missions 3, 4 and 5, and then passes to that player.

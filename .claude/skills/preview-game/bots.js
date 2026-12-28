// Fills seats in a local game so that one person can try the UI. See SKILL.md.
// Run it from a checkout that has node_modules:
//   node bots.js [--port 3200] [--count 4]   join as bots and play until stopped
//   node bots.js [--port 3200] --who         print who is in the game, without joining
const io = require(require.resolve('socket.io-client', { paths: [process.cwd()] }));

const NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank', 'Grace', 'Heidi', 'Ivan'];
const EVIL_ROLES = /Minion|Morgana|Mordred|Oberon|Brute|Assassin|Agitator|Evil Lancelot/;
const APPROVE_CHANCE = 0.8;
const EVIL_FAIL_CHANCE = 0.6;

const option = (name, fallback) => {
  const index = process.argv.indexOf('--' + name);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};
const port = option('port', 3200);
const count = option('count', 4);
const url = 'http://localhost:' + port;

const pick = list => list[Math.floor(Math.random() * list.length)];
const pickSeveral = (list, size) => list
  .map(value => ({ value, order: Math.random() }))
  .sort((a, b) => a.order - b.order)
  .slice(0, size)
  .map(item => item.value);

const fail = message => {
  console.error(message);
  process.exit(1);
};

const printPlayers = () => {
  const socket = io(url, { forceNew: true, reconnection: false });
  socket.on('connect', () => socket.emit('get users'));
  socket.on('connect_error', () => fail('No server at ' + url));
  socket.on('user list', data => {
    const people = data.users.filter(user => !NAMES.includes(user));
    console.log('People: ' + (people.join(', ') || 'none'));
    console.log('Bots: ' + (data.users.filter(user => NAMES.includes(user)).join(', ') || 'none'));
    console.log('Quest ' + data.questIndex + ', vote ' + data.voteTrack);
    process.exit(0);
  });
};

const startBot = name => {
  const socket = io(url, { forceNew: true });
  // Wait a moment before answering, so that a person can follow the game
  const reply = (event, data, delay) => setTimeout(() => socket.emit(event, data), delay + Math.random() * 1000);
  let token; // Proves that this bot owns its seat when it reconnects during a game
  let users = [];
  let isEvil = false;
  let goodPlayers = [];
  let teamTimer;

  // Also runs when the server restarts, so the bots rejoin by themselves
  socket.on('connect', () => socket.emit('add user', name, token));
  socket.on('login', data => {
    token = data.token;
    console.log(name + ' joined ' + url);
  });
  socket.on('username taken', () => fail(name + ' is already in the game. Are other bots running on port ' + port + '?'));
  // People who joined during the game cannot be on a team
  socket.on('user list', data => { users = data.users.filter(user => !(data.watching || []).includes(user)); });
  socket.on('role assigned', data => { isEvil = EVIL_ROLES.test(data.role); });
  socket.on('lancelot team', data => { isEvil = data.team === 'evil'; });

  // Every client asks the server for a team, so this arrives several times: answer once
  socket.on('request team selection', data => {
    clearTimeout(teamTimer);
    teamTimer = setTimeout(() => {
      socket.emit('confirm team', { team: pickSeveral(users, data.requiredTeamSize) });
    }, 2500);
  });
  socket.on('request vote', () => {
    reply('submit vote', { vote: Math.random() < APPROVE_CHANCE ? 'y' : 'n' }, 1000);
  });
  socket.on('request quest vote', () => {
    reply('submit quest vote', { vote: isEvil && Math.random() < EVIL_FAIL_CHANCE ? 'n' : 'y' }, 1500);
  });
  socket.on('request flip', data => {
    if (Math.random() < EVIL_FAIL_CHANCE) reply('submit flip', { target: pick(data.targets) }, 500);
  });
  socket.on('request lady choice', data => {
    reply('submit lady choice', { target: pick(data.eligiblePlayers) }, 3000);
  });
  socket.on('request assassin guess', data => {
    goodPlayers = data.goodTeamPlayers;
    reply('submit assassin guess', { guess: pick(goodPlayers) }, 4000);
  });
  socket.on('assassin guess partial', data => {
    const remaining = goodPlayers.filter(player => !data.guessedTargets.includes(player));
    reply('submit assassin guess', { guess: pick(remaining) }, 3000);
  });
};

if (!Number.isInteger(port) || !(count >= 1 && count <= NAMES.length)) {
  fail('Usage: node bots.js [--port 3200] [--count 1-' + NAMES.length + '] [--who]');
}
if (process.argv.includes('--who')) {
  printPlayers();
} else {
  // Join one after another so that the seat order is predictable
  NAMES.slice(0, count).forEach((name, index) => setTimeout(() => startBot(name), index * 200));
}

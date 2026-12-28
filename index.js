// Setup basic express server
var express = require('express');
var app = express();
var path = require('path');
var server = require('http').createServer(app);
var io = require('socket.io')(server);
var port = process.env.PORT || 3000;

server.listen(port, () => {
  console.log('Server listening at port %d', port);
});

// Routing
app.use(express.static(path.join(__dirname, 'public')));

// Chatroom

var numUsers = 0;
var players = []; // Array to track connected players: {socketId, username}
var roleSets = [{}]; // Array to track role sets: [{username: [role, ...]}, ...]
var roleAssignments = {}; // Object to track actual role assignments: {username: [role, ...]}

// Voting state
var currentVote = null; // {team: [...], leader: '...', votes: {username: 'y'|'n'}, questIndex: number}
var currentQuestVote = null; // {questIndex: number, team: [...], votes: {username: 'y'|'n'}, flips: [username, ...]}
var currentQuestIndex = 1; // Track current quest index
var currentVoteTrack = 1; // Track current vote track (1-5)
var questResults = {}; // Track quest results: {questIndex: 'success'|'fail'}
var assassinPhase = false; // Track if assassin phase is active
var globalAssassinInfo = null; // Store assassin info: {player: {...}, targets: [...], description: '...', needsBoth: boolean, guessedTargets: []}

var usedFlips = []; // Agitators who have flipped a vote this game

// Lancelot state
var lancelotDeck = []; // Cards still to be drawn, empty if the Lancelots are not in the game
var lancelotCards = {}; // Cards drawn so far: {questIndex: 'switch'|'no change'}

// Lady of the Lake state
var ladyOption = false; // The checkbox: whether the next game uses the Lady of the Lake
var ladyInPlay = false; // Whether the current game uses it (fixed when roles are assigned)
var ladyHolder = null; // Username of the current holder
var ladyPastHolders = []; // Everyone who has held it this game, including the current holder
var ladyChoicePending = false; // True while the holder has yet to pick a player

// Constants
var REVEAL_TEXT_NOTHING = 'You know nothing, good luck!';
var EVIL_ROLES = ['Minion', 'Morgana', 'Assassin', 'Mordred', 'Oberon', 'Brute', 'Agitator', 'Evil Lancelot'];
var GOOD_ROLES = ['Servant', 'Merlin', 'Percival', 'Merlin Pure', 'Tristan', 'Isolde', 'Good Lancelot'];
var LANCELOT_ROLES = ['Good Lancelot', 'Evil Lancelot'];
// Servant and Minion mean "no special ability", and a Lancelot's team can change
var UNCHAINABLE_ROLES = ['Servant', 'Minion'].concat(LANCELOT_ROLES);

// Function to shuffle array (Fisher-Yates shuffle)
function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Function to check if two roles can be held by the same player (keep in sync with public/main.js)
function canChainRoles(roleA, roleB) {
  if (roleA === roleB) return false;
  if (UNCHAINABLE_ROLES.includes(roleA) || UNCHAINABLE_ROLES.includes(roleB)) return false;
  if (EVIL_ROLES.includes(roleA) !== EVIL_ROLES.includes(roleB)) return false;
  // Tristan and Isolde each exist to know the other
  return !(['Tristan', 'Isolde'].includes(roleA) && ['Tristan', 'Isolde'].includes(roleB));
}

// Function to turn a slot sent by a client (a role or an array of roles) into an array of roles.
// Returns null if it is not a valid combination.
function parseRoleSlot(slot) {
  const roles = [].concat(slot);
  const isValid = roles.length > 0 && roles.every(function(role, index) {
    return (EVIL_ROLES.includes(role) || GOOD_ROLES.includes(role)) &&
      roles.slice(0, index).every(function(other) { return canChainRoles(role, other); });
  });
  return isValid ? roles : null;
}

// Functions to query the roles assigned to a player
function hasRole(username, role) {
  return (roleAssignments[username] || []).includes(role);
}

// The team a role is on now: the Lancelots swap teams with every switch card
function isEvilRole(role) {
  const isSwitched = LANCELOT_ROLES.includes(role) &&
    Object.values(lancelotCards).filter(function(card) { return card === 'switch'; }).length % 2 === 1;
  return EVIL_ROLES.includes(role) !== isSwitched;
}

function isEvilPlayer(username) {
  return (roleAssignments[username] || []).some(isEvilRole);
}

function isGoodPlayer(username) {
  return (roleAssignments[username] || []).some(function(role) { return !isEvilRole(role); });
}

function getPlayersWithRole(role) {
  return Object.keys(roleAssignments).filter(function(username) { return hasRole(username, role); });
}

// Function to get the display text for a player's roles, e.g. "Morgana & Brute"
function getRoleText(username) {
  return roleAssignments[username].join(' & ');
}

// Function to check if there's only one Servant in role assignments
function hasSingleServant(roleAssignments) {
  let servantCount = 0;
  Object.keys(roleAssignments).forEach(function(username) {
    if (roleAssignments[username].includes('Servant')) {
      servantCount++;
    }
  });
  return servantCount === 1;
}

// Function to replace "Servant" with "Norman" in text if there's only one Servant
function replaceServantWithNorman(text, roleAssignments) {
  if (hasSingleServant(roleAssignments)) {
    return text.replace(/Servant/g, 'Norman');
  }
  return text;
}

// Function to get reveal information for a player, combining what each of their roles knows
function getRevealInfo(playerUsername) {
  const otherPlayers = Object.keys(roleAssignments).filter(function(username) {
    return username !== playerUsername;
  });
  const reveals = [];
  const addReveal = function(label, usernames) {
    if (usernames.length > 0) {
      reveals.push(label + ' - ' + usernames.join(', '));
    }
  };
  
  if (hasRole(playerUsername, 'Merlin Pure')) {
    // Knows exact roles of every other player, which covers anything a chained role would know
    if (otherPlayers.length > 0) {
      reveals.push(otherPlayers.map(function(username) {
        return username + ' is ' + getRoleText(username);
      }).join(', '));
    }
  } else {
    if (isEvilPlayer(playerUsername) && !hasRole(playerUsername, 'Oberon') && !hasRole(playerUsername, 'Evil Lancelot')) {
      // Knows other minions of Mordred. Oberon doesn't know them and they don't know him (reflexive)
      addReveal('Minions of Mordred', otherPlayers.filter(function(username) {
        return isEvilPlayer(username) && !hasRole(username, 'Oberon') && !hasRole(username, 'Evil Lancelot');
      }));
      // They know who Evil Lancelot is, but Evil Lancelot doesn't know them
      addReveal('Evil Lancelot', getPlayersWithRole('Evil Lancelot'));
    }
    
    if (hasRole(playerUsername, 'Merlin')) {
      // Knows minions of Mordred (evil players except Mordred)
      addReveal('Minions of Mordred', otherPlayers.filter(function(username) {
        return isEvilPlayer(username) && !hasRole(username, 'Mordred');
      }));
    }
    
    if (hasRole(playerUsername, 'Percival')) {
      // Knows Merlin and Morgana, but not which is which
      // If Merlin Pure, Percival, and Morgana are all present, Percival sees Merlin Pure and Morgana
      const seesMerlinPure = getPlayersWithRole('Merlin Pure').length > 0 && getPlayersWithRole('Morgana').length > 0;
      const merlinRole = seesMerlinPure ? 'Merlin Pure' : 'Merlin';
      // Sort alphabetically to prevent revealing which is which
      addReveal(merlinRole + ' or Morgana', otherPlayers.filter(function(username) {
        return hasRole(username, merlinRole) || hasRole(username, 'Morgana');
      }).sort());
    }
    
    if (hasRole(playerUsername, 'Tristan')) {
      addReveal('Isolde', getPlayersWithRole('Isolde'));
    }
    
    if (hasRole(playerUsername, 'Isolde')) {
      addReveal('Tristan', getPlayersWithRole('Tristan'));
    }
  }
  
  // Replace "Servant" with "Norman" in reveal text if there's only one Servant
  return replaceServantWithNorman(reveals.join('; ') || REVEAL_TEXT_NOTHING, roleAssignments);
}

// Function to assign roles randomly from selected roles (one array of roles per slot)
function assignRoles(selectedRoles, targetPlayers) {
  // Clear previous assignments
  roleAssignments = {};
  
  // Filter players to only those in targetPlayers list
  const validPlayers = players.filter(function(player) {
    return targetPlayers.indexOf(player.username) !== -1;
  });
  
  // Shuffle both roles and players for random distribution
  const shuffledRoles = shuffleArray([...selectedRoles]);
  const shuffledPlayers = shuffleArray([...validPlayers]);
  
  // Assign roles to players (one slot per player, up to the number of slots)
  shuffledPlayers.forEach(function(player, index) {
    if (index < shuffledRoles.length) {
      roleAssignments[player.username] = shuffledRoles[index];
    }
  });
  
  // Now emit role assignments with reveal information
  Object.keys(roleAssignments).forEach(function(username) {
    const player = players.find(function(p) { return p.username === username; });
    if (player) {
      const playerSocket = io.sockets.connected[player.socketId];
      if (playerSocket) {
        const revealInfo = getRevealInfo(username);
        // Replace "Servant" with "Norman" in role name if there's only one Servant
        const displayRole = replaceServantWithNorman(getRoleText(username), roleAssignments);
        playerSocket.emit('role assigned', {
          role: displayRole,
          reveal: revealInfo
        });
      }
    }
  });
}

// Function to get list of all connected usernames
function getUserList() {
  return players.map(function(p) { return p.username; });
}

// Function to count finished quests with the given result ('success' or 'fail')
function countQuests(result) {
  return Object.keys(questResults).filter(function(questIndex) {
    return questResults[questIndex] === result;
  }).length;
}

// Function to check whether the current game has ended (roles must be assigned again to play on)
function isGameOver() {
  return currentVoteTrack > 5 || countQuests('fail') >= 3 ||
    (countQuests('success') >= 3 && !assassinPhase);
}

// Function to get quest size based on quest index and number of players
function getQuestSize(questIndex, numPlayers) {
  var questSize = {
    '1,5': 2, '1,6': 2, '1,7': 2, '1,8': 3, '1,9': 3, '1,10': 3,
    '2,5': 3, '2,6': 3, '2,7': 3, '2,8': 4, '2,9': 4, '2,10': 4,
    '3,5': 2, '3,6': 4, '3,7': 3, '3,8': 4, '3,9': 4, '3,10': 4,
    '4,5': 3, '4,6': 3, '4,7': 4, '4,8': 5, '4,9': 5, '4,10': 5,
    '5,5': 3, '5,6': 4, '5,7': 4, '5,8': 5, '5,9': 5, '5,10': 5,
  };
  var key = questIndex + ',' + numPlayers;
  return questSize[key] || 0;
}

// Function to ask the leader to propose a team for the current quest
function requestTeamSelection() {
  if (players.length === 0) {
    return;
  }
  drawLancelotCard();
  
  // Calculate required team size (server is single source of truth)
  var numPlayers = players.length;
  if (numPlayers < 5) numPlayers = 5;
  if (numPlayers > 10) numPlayers = 10;
  var requiredTeamSize = getQuestSize(currentQuestIndex, numPlayers);
  
  var leader = players[0];
  var leaderSocket = io.sockets.connected[leader.socketId];
  if (leaderSocket) {
    leaderSocket.emit('request team selection', {
      questIndex: currentQuestIndex,
      requiredTeamSize: requiredTeamSize
    });
  }
  
  // Emit waiting status for team selection
  emitWaitingStatus();
}

// Function to send the public Lady of the Lake state to a socket, or to everyone with io
function emitLadyState(target) {
  target.emit('lady state', {
    option: ladyOption,
    holder: ladyHolder,
    choosing: ladyChoicePending
  });
}

function announceLady(message) {
  io.emit('lady announcement', { message: message });
}

function resetLady() {
  ladyInPlay = false;
  ladyHolder = null;
  ladyPastHolders = [];
  ladyChoicePending = false;
  emitLadyState(io);
}

function giveLadyTo(username) {
  ladyHolder = username;
  ladyPastHolders.push(username);
}

// Players the Lady can be used on or passed to: in the game and never held it
function getLadyTargets() {
  return getUserList().filter(function(username) {
    return roleAssignments[username] && ladyPastHolders.indexOf(username) === -1;
  });
}

// Function to set up the Lady for a new game, if the option is on
function startLadyGame() {
  resetLady();
  if (!ladyOption || players.length === 0) {
    return;
  }
  ladyInPlay = true;
  // The leader is first and the array is in seat order, so the last player is on the leader's right
  giveLadyTo(players[players.length - 1].username);
  emitLadyState(io);
  announceLady(ladyHolder + ' holds the Lady of the Lake.');
}

function requestLadyChoice() {
  emitLadyState(io);
  var holder = players.find(function(p) { return p.username === ladyHolder; });
  var holderSocket = holder && io.sockets.connected[holder.socketId];
  if (holderSocket) {
    holderSocket.emit('request lady choice', {
      eligiblePlayers: getLadyTargets()
    });
  }
}

// Function to start the Lady choice if the quest that is about to begin has one
function startLadyChoice() {
  if (!ladyHolder || currentQuestIndex < 3 || currentQuestIndex > 5) {
    return;
  }
  if (getLadyTargets().length === 0) {
    announceLady('There is nobody left to use the Lady of the Lake on.');
    return;
  }
  ladyChoicePending = true;
  currentVote = null; // A stray team vote must not run alongside the choice
  requestLadyChoice();
}

// Function to keep the Lady going when a player leaves (call after they are removed)
function handleLadyDeparture(username) {
  if (!ladyHolder) {
    return;
  }
  
  if (username === ladyHolder) {
    var heirs = getLadyTargets();
    if (heirs.length > 0) {
      giveLadyTo(heirs[heirs.length - 1]);
      announceLady(username + ' left, so the Lady of the Lake passes to ' + ladyHolder + '.');
    } else {
      ladyHolder = null;
      announceLady(username + ' left and nobody can take the Lady of the Lake.');
    }
  }
  
  if (ladyChoicePending && ladyHolder && getLadyTargets().length > 0) {
    // Ask again: the holder or the list of eligible players may have changed
    requestLadyChoice();
    emitWaitingStatus();
  } else if (ladyChoicePending) {
    ladyChoicePending = false;
    emitLadyState(io);
    announceLady('There is nobody left to use the Lady of the Lake on.');
    requestTeamSelection();
  } else {
    emitLadyState(io);
  }
}

// Function to ask a team member for their quest vote
function requestQuestVote(username) {
  emitToPlayer(username, 'request quest vote', {
    questIndex: currentQuestVote.questIndex,
    team: currentQuestVote.team,
    canFail: !usedFlips.includes(username)
  });
}

// Function to get the players whose quest vote an Agitator can flip now: other team members,
// once per game, and never for the fail that would win the game
function getFlipTargets(username) {
  if (!currentQuestVote || !hasRole(username, 'Agitator') || usedFlips.includes(username) ||
      countQuests('fail') >= 2) {
    return [];
  }
  return currentQuestVote.team.filter(function(member) { return member !== username; });
}

function emitToPlayer(username, event, data) {
  const player = players.find(function(p) { return p.username === username; });
  const playerSocket = player && io.sockets.connected[player.socketId];
  if (playerSocket) {
    playerSocket.emit(event, data);
  }
}

// Function to set up the Lancelot cards for a new game
function startLancelotGame(selectedRoles) {
  const inPlay = selectedRoles.flat().includes('Good Lancelot');
  lancelotDeck = inPlay ? shuffleArray(['no change', 'no change', 'no change', 'switch', 'switch']) : [];
  lancelotCards = {};
}

// Function to draw the Lancelot card for quests 3 to 5, before the first team is proposed.
// Everyone sees the card, but only the Lancelots learn which team they are on.
function drawLancelotCard() {
  const questNumber = countQuests('success') + countQuests('fail') + 1;
  if (lancelotDeck.length === 0 || questNumber < 3 || questNumber > 5 || lancelotCards[questNumber]) {
    return;
  }
  
  const card = lancelotDeck.pop();
  lancelotCards[questNumber] = card;
  io.emit('lancelot cards', { cards: lancelotCards, quest: questNumber });
  
  if (card === 'switch') {
    LANCELOT_ROLES.forEach(function(role) {
      getPlayersWithRole(role).forEach(function(username) {
        emitToPlayer(username, 'lancelot team', { team: isEvilRole(role) ? 'evil' : 'good' });
      });
    });
  }
}

// Function to emit waiting status updates
function emitWaitingStatus() {
  // Clear any existing waiting status first
  io.emit('waiting status', {
    waitingOn: null
  });
  
  // Check for the Lady of the Lake, which comes before team selection
  if (ladyChoicePending) {
    io.emit('waiting status', {
      waitingOn: [ladyHolder],
      context: 'lady of the lake'
    });
    return;
  }
  
  // Check for team selection (leader needs to propose team)
  if (players.length > 0 && !currentVote && !currentQuestVote && !assassinPhase && !isGameOver()) {
    var leader = players[0];
    // Only emit if we're in a game (roles assigned)
    if (Object.keys(roleAssignments).length > 0) {
      io.emit('waiting status', {
        waitingOn: [leader.username],
        context: 'team selection'
      });
      return;
    }
  }
  
  // Check for votes
  if (currentVote) {
    var waitingOnVotes = [];
    players.forEach(function(player) {
      if (!currentVote.votes[player.username]) {
        waitingOnVotes.push(player.username);
      }
    });
    if (waitingOnVotes.length > 0) {
      io.emit('waiting status', {
        waitingOn: waitingOnVotes,
        context: 'vote'
      });
      return;
    }
  }
  
  // Check for quest votes
  if (currentQuestVote) {
    var waitingOnQuestVotes = [];
    currentQuestVote.team.forEach(function(teamMember) {
      if (!currentQuestVote.votes[teamMember]) {
        waitingOnQuestVotes.push(teamMember);
      }
    });
    if (waitingOnQuestVotes.length > 0) {
      io.emit('waiting status', {
        waitingOn: waitingOnQuestVotes,
        context: 'quest vote'
      });
      return;
    }
  }
  
  // Check for assassin guess
  if (assassinPhase && globalAssassinInfo) {
    io.emit('waiting status', {
      waitingOn: [globalAssassinInfo.player.username],
      context: 'assassin guess'
    });
    return;
  }
}

io.on('connection', (socket) => {
  var addedUser = false;

  // when the client emits 'new message', this listens and executes
  socket.on('new message', (data) => {
    // we tell the client to execute 'new message'
    socket.broadcast.emit('new message', {
      username: socket.username,
      message: data
    });
  });

  // when the client emits 'add user', this listens and executes
  socket.on('add user', (username) => {
    if (addedUser) return;

    // Check if username is already taken
    var usernameTaken = players.some(function(player) {
      return player.username === username;
    });

    if (usernameTaken) {
      // Username is already taken, emit error
      socket.emit('username taken', {
        message: 'Username "' + username + '" is already taken. Please choose another.'
      });
      return;
    }

    // we store the username in the socket session for this client
    socket.username = username;
    ++numUsers;
    addedUser = true;
    
    // Add player to the players array
    players.push({
      socketId: socket.id,
      username: username
    });
    
    socket.emit('login', {
      numUsers: numUsers
    });
    // echo globally (all clients) that a person has connected
    socket.broadcast.emit('user joined', {
      username: socket.username,
      numUsers: numUsers
    });
    
    // Send updated user list to all clients
    io.emit('user list', {
      users: getUserList(),
      voteTrack: currentVoteTrack,
      questIndex: currentQuestIndex
    });
    
    // Also send current role sets
    io.emit('role sets updated', {
      roleSets: roleSets
    });
    
    emitLadyState(socket);
    if (!isGameOver()) {
      socket.emit('lancelot cards', { cards: lancelotCards });
    }
  });

  // when the client emits 'typing', we broadcast it to others
  socket.on('typing', () => {
    socket.broadcast.emit('typing', {
      username: socket.username
    });
  });

  // when the client emits 'stop typing', we broadcast it to others
  socket.on('stop typing', () => {
    socket.broadcast.emit('stop typing', {
      username: socket.username
    });
  });

  // when the user disconnects.. perform this
  socket.on('disconnect', () => {
    if (addedUser) {
      --numUsers;
      
      // Remove player from players array
      players = players.filter(p => p.socketId !== socket.id);

      // echo globally that this client has left
      socket.broadcast.emit('user left', {
        username: socket.username,
        numUsers: numUsers
      });
      
      // Remove user from all role sets
      roleSets.forEach(function(roleSet) {
        if (roleSet[socket.username]) {
          delete roleSet[socket.username];
        }
      });
      
      // Remove user's role assignment if they had one
      if (roleAssignments[socket.username]) {
        delete roleAssignments[socket.username];
      }
      
      // Send updated user list to all clients
      io.emit('user list', {
        users: getUserList(),
        voteTrack: currentVoteTrack,
        questIndex: currentQuestIndex
      });
      
      // Also send updated role sets
      io.emit('role sets updated', {
        roleSets: roleSets
      });
      
      handleLadyDeparture(socket.username);
    }
  });

  // Handle request for user list
  socket.on('get users', () => {
    socket.emit('user list', {
      users: getUserList(),
      voteTrack: currentVoteTrack,
      questIndex: currentQuestIndex
    });
    // Also send current role sets
    socket.emit('role sets updated', {
      roleSets: roleSets
    });
  });

  // Tell the client that a role combination was rejected, and put its dropdowns back in sync
  const rejectRoleCombination = () => {
    socket.emit('role assignment error', {
      message: 'Those roles cannot be combined.'
    });
    socket.emit('role sets updated', {
      roleSets: roleSets
    });
  };

  // Handle role selection change in a specific role set
  // data.position is the index of the changed role within the slot; an empty role removes it
  socket.on('role selection changed', (data) => {
    if (data.roleSetIndex !== undefined && data.username && data.role !== undefined) {
      var roleSetIndex = parseInt(data.roleSetIndex);
      // Ensure the role set exists
      while (roleSets.length <= roleSetIndex) {
        roleSets.push({});
      }
      
      var roles = (roleSets[roleSetIndex][data.username] || []).slice();
      var position = Math.min(Math.max(parseInt(data.position) || 0, 0), roles.length);
      if (data.role === '') {
        roles.splice(position, 1);
      } else {
        roles[position] = data.role;
      }
      
      if (roles.length === 0) {
        delete roleSets[roleSetIndex][data.username];
      } else if (parseRoleSlot(roles)) {
        roleSets[roleSetIndex][data.username] = roles;
      } else {
        rejectRoleCombination();
        return;
      }
      
      // Broadcast updated role sets to all clients
      io.emit('role sets updated', {
        roleSets: roleSets
      });
    }
  });

  // Handle adding a new role set
  socket.on('add role set', (data) => {
    var newRoleSet = {};
    // If prefill data is provided, use it
    if (data && data.prefill && typeof data.prefill === 'object') {
      Object.keys(data.prefill).forEach(function(username) {
        newRoleSet[username] = parseRoleSlot(data.prefill[username]);
      });
      if (Object.values(newRoleSet).includes(null)) {
        rejectRoleCombination();
        return;
      }
    }
    roleSets.push(newRoleSet);
    // Broadcast updated role sets to all clients
    io.emit('role sets updated', {
      roleSets: roleSets
    });
  });

  // Handle deleting a role set
  socket.on('delete role set', (data) => {
    if (data.roleSetIndex !== undefined && roleSets.length > 1) {
      var roleSetIndex = parseInt(data.roleSetIndex);
      // Ensure the index is valid
      if (roleSetIndex >= 0 && roleSetIndex < roleSets.length) {
        // Remove the role set at the specified index
        roleSets.splice(roleSetIndex, 1);
        // Ensure we always have at least one role set
        if (roleSets.length === 0) {
          roleSets.push({});
        }
        // Broadcast updated role sets to all clients
        io.emit('role sets updated', {
          roleSets: roleSets
        });
      }
    }
  });

  // Handle the Lady of the Lake checkbox (applies from the next role assignment)
  socket.on('lady option changed', (data) => {
    if (data && typeof data.enabled === 'boolean') {
      ladyOption = data.enabled;
      emitLadyState(io);
    }
  });

  // Handle role assignment request
  socket.on('assign roles', (data) => {
    // Every connected player needs a role. Clients check this too, but someone may have just joined
    if (!data || !Array.isArray(data.selectedRoles) || !Array.isArray(data.players) ||
        data.selectedRoles.length !== players.length ||
        !players.every(function(player) { return data.players.includes(player.username); })) {
      socket.emit('role assignment error', {
        message: 'Every player needs a role before the game can start.'
      });
      return;
    }
    
    if (data.selectedRoles && Array.isArray(data.selectedRoles) && 
        data.players && Array.isArray(data.players)) {
      
      const selectedRoles = data.selectedRoles.map(parseRoleSlot);
      if (selectedRoles.includes(null)) {
        rejectRoleCombination();
        return;
      }
      
      const countRole = function(role) {
        return selectedRoles.filter(function(roles) { return roles.includes(role); }).length;
      };
      if (countRole('Good Lancelot') !== countRole('Evil Lancelot') || countRole('Good Lancelot') > 1) {
        socket.emit('role assignment error', {
          message: 'Good Lancelot and Evil Lancelot must be in the game together, one of each.'
        });
        return;
      }
      
      // Reset game state for new game
      currentQuestIndex = 1;
      currentVoteTrack = 1;
      questResults = {};
      currentVote = null;
      currentQuestVote = null;
      usedFlips = [];
      assassinPhase = false;
      globalAssassinInfo = null;
      
      // Clear any existing waiting status
      io.emit('waiting status', {
        waitingOn: null
      });
      
      startLancelotGame(selectedRoles);
      assignRoles(selectedRoles, data.players);
      io.emit('lancelot cards', { cards: lancelotCards });
      
      // Send updated state to all clients
      io.emit('user list', {
        users: getUserList(),
        voteTrack: currentVoteTrack,
        questIndex: currentQuestIndex
      });
      
      startLadyGame();
      
      // Emit waiting status for team selection (after a small delay to ensure roles are assigned)
      setTimeout(function() {
        emitWaitingStatus();
      }, 100);
    }
  });

  // Handle team selection confirmation
  socket.on('confirm team', (data) => {
    // The Lady of the Lake is used before a team is proposed, and one proposal is handled at a time
    if (ladyChoicePending || currentVote || currentQuestVote) {
      return;
    }
    
    if (data.team && Array.isArray(data.team)) {
      // Validate team size
      var numPlayers = players.length;
      if (numPlayers < 5) numPlayers = 5;
      if (numPlayers > 10) numPlayers = 10;
      
      var requiredTeamSize = getQuestSize(currentQuestIndex, numPlayers);
      
      if (data.team.length !== requiredTeamSize) {
        // Team size is incorrect, notify the leader
        socket.emit('team size error', {
          message: 'Team size must be exactly ' + requiredTeamSize + ' players for Quest ' + currentQuestIndex + '. You selected ' + data.team.length + ' players.',
          requiredSize: requiredTeamSize,
          actualSize: data.team.length,
          questIndex: currentQuestIndex
        });
        return;
      }
      
      // Initialize voting
      currentVote = {
        team: data.team,
        leader: socket.username,
        votes: {},
        questIndex: currentQuestIndex
      };
      
      // Broadcast the selected team to all players and request votes
      io.emit('team selected', {
        leader: socket.username,
        team: data.team
      });
      
      // Request votes from all players
      io.emit('request vote', {
        team: data.team,
        leader: socket.username,
        voteTrack: currentVoteTrack,
        questIndex: currentQuestIndex
      });
      
      // Emit waiting status
      emitWaitingStatus();
    }
  });

  // Handle vote submission
  socket.on('submit vote', (data) => {
    if (currentVote && data.vote && (data.vote === 'y' || data.vote === 'n')) {
      // Record the vote
      currentVote.votes[socket.username] = data.vote;
      
      // Emit updated waiting status
      emitWaitingStatus();
      
      // Check if all players have voted
      var allVoted = true;
      players.forEach(function(player) {
        if (!currentVote.votes[player.username]) {
          allVoted = false;
        }
      });
      
      if (allVoted) {
        // Count votes and collect voter identities
        var approveCount = 0;
        var rejectCount = 0;
        var approveVoters = [];
        var rejectVoters = [];
        
        Object.keys(currentVote.votes).forEach(function(username) {
          if (currentVote.votes[username] === 'y') {
            approveCount++;
            approveVoters.push(username);
          } else {
            rejectCount++;
            rejectVoters.push(username);
          }
        });
        
        var totalVotes = approveCount + rejectCount;
        var majority = Math.floor(totalVotes / 2) + 1;
        var approved = approveCount >= majority;
        
        // Increment vote track if rejected
        if (!approved) {
          currentVoteTrack++;
        }
        
        // Broadcast result with individual votes
        io.emit('vote result', {
          approved: approved,
          approveCount: approveCount,
          rejectCount: rejectCount,
          approveVoters: approveVoters,
          rejectVoters: rejectVoters,
          team: currentVote.team,
          leader: currentVote.leader,
          voteTrack: currentVoteTrack
        });
        
        // Check if vote track reached 5 - evil team wins
        if (currentVoteTrack > 5 && !approved) {
          resetLady();
          io.emit('game over', {
            winner: 'evil',
            reason: 'Vote track reached 5. Spies win!'
          });

          // Clear current vote and stop processing
          currentVote = null;
          emitWaitingStatus();
          return;
        }
        
        // If approved, start quest voting instead of immediately proceeding
        if (approved && currentVote.questIndex) {
          // Initialize quest voting
          currentQuestVote = {
            questIndex: currentVote.questIndex,
            team: currentVote.team,
            votes: {},
            flips: []
          };
          
          // Request quest votes from team members only
          currentQuestVote.team.forEach(requestQuestVote);
          
          // Offer the flip to Agitators only, so that nobody else learns of it
          getPlayersWithRole('Agitator').forEach(function(username) {
            const targets = getFlipTargets(username);
            if (targets.length > 0) {
              emitToPlayer(username, 'request flip', { targets: targets });
            }
          });
          
          // Emit waiting status for quest votes
          emitWaitingStatus();
        }
        
        // Rotate leader (both for approved and rejected)
        if (players.length > 1) {
          var firstPlayer = players.shift();
          players.push(firstPlayer);
          
          // Send updated user list to all clients
          io.emit('user list', {
            users: getUserList(),
            voteTrack: currentVoteTrack,
            questIndex: currentQuestIndex
          });
        }
        
        // Clear current vote
        currentVote = null;
        
        // Clear waiting status
        emitWaitingStatus();
      }
    }
  });

  // Handle quest vote submission
  socket.on('submit quest vote', (data) => {
    if (currentQuestVote && data.vote && (data.vote === 'y' || data.vote === 'n')) {
      // Only accept votes from team members
      if (currentQuestVote.team.indexOf(socket.username) === -1) {
        return;
      }
      
      // An Agitator who has flipped a vote can no longer fail quests
      if (data.vote === 'n' && usedFlips.includes(socket.username)) {
        requestQuestVote(socket.username);
        return;
      }
      
      // Record the vote
      currentQuestVote.votes[socket.username] = data.vote;
      
      // Emit updated waiting status
      emitWaitingStatus();
      
      // Check if all team members have voted
      var allVoted = true;
      currentQuestVote.team.forEach(function(teamMember) {
        if (!currentQuestVote.votes[teamMember]) {
          allVoted = false;
        }
      });
      
      if (allVoted) {
        // Count votes
        var successCount = 0;
        var failCount = 0;
        
        Object.keys(currentQuestVote.votes).forEach(function(username) {
          // Two Agitators flipping the same vote cancel out
          const flipCount = currentQuestVote.flips.filter(function(target) { return target === username; }).length;
          if ((currentQuestVote.votes[username] === 'y') === (flipCount % 2 === 0)) {
            successCount++;
          } else {
            failCount++;
          }
        });
        
        // Determine quest success/failure: if there's a single FAIL vote, quest fails
        var questSucceeded = failCount === 0;
        
        // Store quest result
        questResults[currentQuestVote.questIndex] = questSucceeded ? 'success' : 'fail';
        
        var successfulQuests = countQuests('success');
        var failedQuests = countQuests('fail');
        
        // Reset vote track to 1 when quest completes
        currentVoteTrack = 1;
        
        // Broadcast quest result to all players
        io.emit('quest result', {
          questIndex: currentQuestVote.questIndex,
          team: currentQuestVote.team,
          successCount: successCount,
          failCount: failCount,
          questSucceeded: questSucceeded,
          successfulQuests: successfulQuests,
          failedQuests: failedQuests,
          voteTrack: currentVoteTrack
        });
        
        // Check if good team has won 3 quests - trigger assassin phase
        if (successfulQuests >= 3) {
          // Check if there's a Merlin, Merlin Pure, or Tristan/Isolde pair
          var hasMerlin = getPlayersWithRole('Merlin').length > 0;
          var hasMerlinPure = getPlayersWithRole('Merlin Pure').length > 0;
          var hasTristan = getPlayersWithRole('Tristan').length > 0;
          var hasIsolde = getPlayersWithRole('Isolde').length > 0;
          
          var shouldTriggerAssassin = hasMerlin || hasMerlinPure || (hasTristan && hasIsolde);
          
          if (shouldTriggerAssassin) {
            assassinPhase = true;
            
            // The assassin is the player holding that role, or any evil player if nobody does
            var assassinCandidates = players.filter(function(player) {
              return hasRole(player.username, 'Assassin');
            });
            if (assassinCandidates.length === 0) {
              assassinCandidates = players.filter(function(player) {
                return isEvilPlayer(player.username);
              });
            }
            
            if (assassinCandidates.length > 0) {
              var assassinPlayer = assassinCandidates[Math.floor(Math.random() * assassinCandidates.length)];
              
              // Determine who the assassin needs to kill
              var assassinTargets = [];
              var targetDescription = '';
              
              if (hasMerlin) {
                assassinTargets = getPlayersWithRole('Merlin');
                targetDescription = 'Merlin';
              } else if (hasMerlinPure) {
                assassinTargets = getPlayersWithRole('Merlin Pure');
                targetDescription = 'Merlin Pure';
              } else if (hasTristan && hasIsolde) {
                // Need to kill BOTH Tristan and Isolde
                Object.keys(roleAssignments).forEach(function(username) {
                  if (hasRole(username, 'Tristan') || hasRole(username, 'Isolde')) {
                    assassinTargets.push(username);
                  }
                });
                targetDescription = 'both Tristan and Isolde';
              }
              
              // Store assassin info (we'll need to track this for win condition checking)
              // We'll store it in a variable accessible to the guess handler
              var currentAssassinInfo = {
                player: assassinPlayer,
                targets: assassinTargets,
                description: targetDescription,
                needsBoth: !hasMerlin && !hasMerlinPure && hasTristan && hasIsolde,
                guessedTargets: [] // Track which targets have been correctly guessed
              };
              
              // Notify all players that assassin phase has begun
              io.emit('assassin phase started', {
                assassin: assassinPlayer.username
              });
              
              // Then request assassin to make their guess (with delay to ensure message order)
              var assassinSocket = io.sockets.connected[assassinPlayer.socketId];
              if (assassinSocket) {
                // Get minions of Mordred (evil players except self and Oberon)
                const minions = [];
                Object.keys(roleAssignments).forEach(function(username) {
                  if (username === assassinPlayer.username) return; // Don't include self
                  if (isEvilPlayer(username) && !hasRole(username, 'Oberon')) {
                    minions.push(username);
                  }
                });
                
                // Get good team players (only these can be guessed)
                const goodTeamPlayers = Object.keys(roleAssignments).filter(isGoodPlayer);
                
                setTimeout(function() {
                  assassinSocket.emit('request assassin guess', {
                    players: getUserList(),
                    goodTeamPlayers: goodTeamPlayers,
                    minionsOfMordred: minions.length > 0 ? minions : null,
                    targets: assassinTargets,
                    targetDescription: targetDescription,
                    needsBoth: currentAssassinInfo.needsBoth
                  });
                  
                  // Store assassin info globally for win condition checking
                  globalAssassinInfo = currentAssassinInfo;
                  
                  // Emit waiting status for assassin guess
                  emitWaitingStatus();
                }, 500); // Small delay to ensure general message arrives first
              }
            } else {
              // No evil players in game (shouldn't happen, but handle it)
              resetLady();
              io.emit('game over', {
                winner: 'good',
                reason: 'Good team won 3 quests'
              });
            }
          } else {
            // No Merlin/Merlin Pure/Tristan-Isolde, good team wins immediately
            resetLady();
            io.emit('game over', {
              winner: 'good',
              reason: 'Good team won 3 quests'
            });
          }
        } else if (failedQuests >= 3) {
          resetLady();
          io.emit('game over', {
            winner: 'evil',
            reason: '3 quests failed'
          });
        } else {
          // Increment quest index for next quest
          currentQuestIndex++;
          startLadyChoice();
        }
        
        // Clear quest vote
        currentQuestVote = null;
        
        // Clear waiting status
        emitWaitingStatus();
      }
    }
  });

  // Handle an Agitator flipping a team member's quest vote
  socket.on('submit flip', (data) => {
    const target = data && data.target;
    if (!getFlipTargets(socket.username).includes(target)) {
      return;
    }
    
    currentQuestVote.flips.push(target);
    usedFlips.push(socket.username);
    socket.emit('flip accepted', { target: target });
    
    // They can no longer fail, so ask again if their own vote is still to come
    if (currentQuestVote.team.includes(socket.username) && !currentQuestVote.votes[socket.username]) {
      requestQuestVote(socket.username);
    }
  });

  // Handle request to start team selection for a quest
  socket.on('start team selection', (data) => {
    // Don't allow team selection during assassin phase or a Lady of the Lake choice
    if (assassinPhase || ladyChoicePending) {
      return;
    }
    // Clients request this on a timer, so it can arrive after the game has ended or voting has begun
    if (isGameOver() || currentVote || currentQuestVote) {
      return;
    }
    
    if (data.questIndex && players.length > 0) {
      // Update current quest index if provided. With the Lady in play the server's own
      // index stands, so that a client cannot jump past a quest where she is used.
      if (!ladyInPlay) {
        currentQuestIndex = data.questIndex;
      }
      
      requestTeamSelection();
    }
  });

  // Handle the Lady of the Lake holder's choice
  socket.on('submit lady choice', (data) => {
    if (!ladyChoicePending || socket.username !== ladyHolder) {
      return;
    }
    
    var target = data && data.target;
    if (getLadyTargets().indexOf(target) === -1) {
      socket.emit('lady choice error', {
        message: 'You cannot use the Lady of the Lake on that player.'
      });
      requestLadyChoice();
      return;
    }
    
    // Only the holder learns the loyalty
    socket.emit('lady result', {
      target: target,
      loyalty: isEvilPlayer(target) ? 'evil' : 'good'
    });
    
    ladyChoicePending = false;
    giveLadyTo(target);
    emitLadyState(io);
    announceLady(socket.username + ' used the Lady of the Lake on ' + target + ', who now holds it.');
    requestTeamSelection();
  });

  // Handle assassin guess submission
  socket.on('submit assassin guess', (data) => {
    if (!assassinPhase || !globalAssassinInfo) {
      return;
    }
    
    // Verify the sender is the selected assassin
    if (socket.username !== globalAssassinInfo.player.username) {
      return;
    }
    
    if (data.guess && typeof data.guess === 'string') {
      var guessedPlayer = data.guess;
      
      // Validate that the guessed player is on the good team
      if (!isGoodPlayer(guessedPlayer)) {
        // Invalid guess - must be a good team member
        socket.emit('assassin guess error', {
          message: 'You can only guess players on the good team. Please select a good team member.'
        });
        return;
      }
      
      // Check if the guess is correct based on win conditions
      var isCorrectTarget = globalAssassinInfo.targets.indexOf(guessedPlayer) !== -1;
      
      if (globalAssassinInfo.needsBoth) {
        // Need to kill BOTH Tristan and Isolde
        if (isCorrectTarget) {
          // Add to guessed targets if not already there
          if (globalAssassinInfo.guessedTargets.indexOf(guessedPlayer) === -1) {
            globalAssassinInfo.guessedTargets.push(guessedPlayer);
          }
          
          // Check if both targets have been guessed
          var allTargetsGuessed = globalAssassinInfo.targets.every(function(target) {
            return globalAssassinInfo.guessedTargets.indexOf(target) !== -1;
          });
          
          if (allTargetsGuessed) {
            // Both targets guessed correctly - evil wins
            assassinPhase = false;
            var assassinInfo = globalAssassinInfo;
            globalAssassinInfo = null;
            
            // Clear waiting status
            io.emit('waiting status', {
              waitingOn: null
            });
            
            var reason = 'Assassin correctly identified both ' + assassinInfo.description + ': ' + assassinInfo.guessedTargets.join(' and ');
            resetLady();
            io.emit('game over', {
              winner: 'evil',
              reason: reason,
              guessedPlayers: assassinInfo.guessedTargets,
              targetDescription: assassinInfo.description
            });
          } else {
            // One target guessed correctly, but need the other one too
            var remainingTargets = globalAssassinInfo.targets.filter(function(target) {
              return globalAssassinInfo.guessedTargets.indexOf(target) === -1;
            });
            socket.emit('assassin guess partial', {
              message: 'Correct! You identified ' + guessedPlayer + '. You still need to identify: ' + remainingTargets.join(' and '),
              guessedTargets: globalAssassinInfo.guessedTargets,
              remainingTargets: remainingTargets
            });
            // Emit waiting status to allow another guess
            emitWaitingStatus();
            return; // Don't end the game yet
          }
        } else {
          // Wrong guess - good wins
          assassinPhase = false;
          var assassinInfo = globalAssassinInfo;
          globalAssassinInfo = null;
          
          // Clear waiting status
          io.emit('waiting status', {
            waitingOn: null
          });
          
          var actualTargets = assassinInfo.targets.map(function(target) {
            return target + ' (' + getRoleText(target) + ')';
          }).join(' and ');
          resetLady();
          io.emit('game over', {
            winner: 'good',
            reason: 'Assassin incorrectly guessed ' + guessedPlayer + '. The targets were: ' + actualTargets,
            guessedPlayer: guessedPlayer,
            actualTargets: assassinInfo.targets
          });
        }
      } else {
        // Need to kill Merlin or Merlin Pure - single target
        if (isCorrectTarget) {
          // Correct guess - evil wins
          assassinPhase = false;
          var assassinInfo = globalAssassinInfo;
          globalAssassinInfo = null;
          
          // Clear waiting status
          io.emit('waiting status', {
            waitingOn: null
          });
          
          var reason = 'Assassin correctly identified ' + assassinInfo.description + ': ' + guessedPlayer;
          resetLady();
          io.emit('game over', {
            winner: 'evil',
            reason: reason,
            guessedPlayer: guessedPlayer,
            targetDescription: assassinInfo.description
          });
        } else {
          // Wrong guess - good wins
          assassinPhase = false;
          var assassinInfo = globalAssassinInfo;
          globalAssassinInfo = null;
          
          // Clear waiting status
          io.emit('waiting status', {
            waitingOn: null
          });
          
          var actualTargets = assassinInfo.targets.map(function(target) {
            return target + ' (' + getRoleText(target) + ')';
          }).join(', ');
          resetLady();
          io.emit('game over', {
            winner: 'good',
            reason: 'Assassin incorrectly guessed ' + guessedPlayer + '. The target was: ' + actualTargets,
            guessedPlayer: guessedPlayer,
            actualTargets: assassinInfo.targets
          });
        }
      }
    }
  });
});

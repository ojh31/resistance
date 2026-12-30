$(function() {
  // Show which revision the server is running (issue #33).
  $.getJSON('/version').done(function (data) {
    if (data && data.sha) {
      $('#commitSha').text(data.sha).attr('title', 'git commit ' + data.sha);
    }
  });

  var FADE_TIME = 150; // ms
  var TYPING_TIMER_LENGTH = 400; // ms
  // Shield colours. White text is readable on all of them.
  var COLORS = [
    '#a33a3f', '#2d7a4e', '#3a62b3', '#ad5518',
    '#7c4097', '#1c7682', '#ac3b74', '#687021',
    '#5d58aa', '#4a6474'
  ];
  // Shapes drawn on the shields (48 x 56), so that colour is not the only difference between players
  var SHIELD_PATTERNS = [
    'M24 2H46V26C46 40 36 49 24 54Z', // Half
    'M2 40L24 18L46 40V54H2Z', // Chevron
    'M2 2H46L2 46Z', // Diagonal
    'M24 2H46V28H24ZM2 28H24V54H2Z', // Quarters
    'M2 2H46V15H2Z' // Band
  ];
  var SHIELD_OUTLINE = 'M2 2H46V26C46 40 36 49 24 54C12 49 2 40 2 26Z';

  // Turn off jQuery's fades and slides for people who ask for less motion
  $.fx.off = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Initialize variables
  var $window = $(window);
  var $usernameInput = $('.usernameInput'); // Input for username
  var $messages = $('.messages'); // Messages area
  var $actionButtons = $('#actionButtons'); // Action buttons container

  var $loginPage = $('.login.page'); // The login page
  var $chatPage = $('.chat.page'); // The chatroom page

  // Prompt for setting a username
  var username;
  var connected = false;
  var typing = false;
  var lastTypingTime;
  var $currentInput = $usernameInput.focus();

  var socket = io();
  
  // Role assignment variables
  var connectedUsers = []; // Array to track all players, in leader order
  var disconnectedUsers = []; // Players of a running game whose seat is held while they are away
  var watchingUsers = []; // Players who joined during a game and wait for the next one
  var isInGame = false; // Whether this player has a role in a running game
  var availableRoles = [
    'Servant', 'Minion','Merlin', 'Percival', 'Morgana',
    'Mordred', 'Oberon', 'Merlin Pure', 'Tristan', 'Isolde',
    'Brute', 'Assassin', 'Agitator', 'Good Lancelot', 'Evil Lancelot',
  ];
  var evilRoles = ['Minion', 'Morgana', 'Mordred', 'Oberon', 'Brute', 'Assassin', 'Agitator', 'Evil Lancelot'];
  // Servant and Minion mean "no special ability", and a Lancelot's team can change
  var unchainableRoles = ['Servant', 'Minion', 'Good Lancelot', 'Evil Lancelot'];
  
  // Role descriptions for tooltips
  var roleDescriptions = {
    'Servant': 'Good team member with no special abilities.',
    'Minion': 'Basic evil team member, knows teammates.',
    'Merlin': 'Good team. Sees all evil players except Mordred.',
    'Percival': 'Good team. Sees Merlin and Morgana, but cannot tell which is which.',
    'Morgana': 'Evil team. Appears as Merlin to Percival.',
    'Mordred': 'Evil team. Invisible to Merlin. Sees other evil players.',
    'Oberon': 'Evil team. Does not know other evil players, and they do not know him.',
    'Merlin Pure': 'Good team. Sees the exact role of every player.',
    'Tristan': 'Good team. Knows who Isolde is.',
    'Isolde': 'Good team. Knows who Tristan is.',
    'Brute': 'Evil team. Cannot fail quests 4 and 5.',
    'Assassin': 'Evil team. If good wins 3 quests, can steal the win by guessing Merlin (or Tristan and Isolde). If nobody has this role, a random evil player guesses.',
    'Agitator': 'Evil team. Once per game, while a quest is being voted on, can secretly flip another team member\'s vote. Cannot fail quests after that, and cannot flip once two quests have failed.',
    'Good Lancelot': 'Starts on the good team. Before quests 3, 4 and 5 a card is drawn from 3 No Change and 2 Switch. On Switch, the two Lancelots secretly swap teams. Needs Evil Lancelot in the game.',
    'Evil Lancelot': 'Starts on the evil team. Evil players know him, but he does not know them. Swaps teams with Good Lancelot when a Switch card is drawn. Needs Good Lancelot in the game.'
  };
  var $playerRoles = $('#playerRoles');
  var $assignButton = $('#assignButton');
  var $ladyCheckbox = $('#ladyCheckbox');
  var $playerCircleContainer = $('#playerCircleContainer');
  var $questTokensContainer = $('#questTokensContainer');
  var $collapseButton = $('#collapseButton');
  var $roleAssignmentContent = $('.roleAssignmentContent');
  var $roleAssignmentError = $('#roleAssignmentError');
  var $gameStatus = $('#gameStatus'); // Who the game is waiting for
  var roleAssignmentCollapsed = false;

  // Role sets state - array of role set objects, each is {username: [role, ...]}
  var roleSets = [{}]; // Start with one empty role set
  
  // Suggested role sets for 5 players (one entry per player, an array if roles are chained)
  var suggestedRoleSets = [
    ['Merlin', 'Percival', 'Servant', 'Morgana', 'Assassin'],
    ['Merlin', 'Tristan', 'Isolde', 'Minion', 'Assassin'],
    ['Servant', 'Tristan', 'Isolde', 'Oberon', 'Assassin'],
    ['Merlin Pure', 'Percival', 'Servant', 'Morgana', 'Assassin'],
    ['Merlin', 'Servant', 'Servant', ['Morgana', 'Assassin'], 'Oberon']
  ];
  var suggestedRoleSetIndex = 0; // Track which suggested set to use next
  var prefillSuggested = false; // Track checkbox state
  
  // Team selection state
  var isSelectingTeam = false;
  var selectedTeam = [];
  var requiredTeamSize = 0;
  var currentQuestIndex = 1;
  var firstTeamTimer = null; // Asks for the first team shortly after roles are assigned
  
  // Voting state
  var isVoting = false;
  var pendingVote = null; // Stores the vote ('y' or 'n') waiting for confirmation
  var currentVoteTrack = 1;
  var voteTrackAtRequest = 1; // Track the vote track number when vote was requested
  
  // Quest voting state
  var isQuestVoting = false;
  var pendingQuestVote = null; // Stores the quest vote ('y' or 'n') waiting for confirmation
  var canFailQuest = true; // False for an Agitator who has flipped a vote
  
  // Lancelot cards drawn so far: {questIndex: 'switch'|'no change'}
  var lancelotCards = {};
  
  // Agitator state
  var flipTargets = []; // Players whose quest vote this player can flip now
  var pendingFlipTarget = null; // Stores the chosen player waiting for confirmation
  
  // Quest results tracking: {questIndex: 'success'|'fail'}
  var questResults = {};
  
  // Vote history tracking: {questIndex: [{voteTrack, team, leader, approveVoters, rejectVoters, approved}]}
  var voteHistory = {};
  
  // Quest mission history tracking: {questIndex: {team, successCount, failCount, questSucceeded}}
  var questMissionHistory = {};
  
  // Assassin phase state
  var isAssassinPhase = false;
  var pendingAssassinGuess = null; // Stores the assassin guess waiting for confirmation
  var goodTeamPlayers = []; // List of good team players (only these can be guessed)
  
  // Lady of the Lake state
  var ladyHolder = null; // Username of the current holder, shown to everyone
  var isLadyPhase = false; // True while this player has to choose who to use it on
  var pendingLadyTarget = null; // Stores the chosen player waiting for confirmation
  var ladyEligiblePlayers = []; // Players this holder can choose

  // Display state for the middle of the table
  var gameInProgress = false; // From role assignment to game over
  var proposedTeam = []; // The team being voted on or on its quest
  var ladyChoosing = false; // True while the holder is choosing
  var tableNotice = null; // {title, detail} shown instead of the current quest

  // Personal rename mappings: {originalName: renamedName}
  var personalRenames = {};
  
  // Load personal renames from localStorage on page load
  try {
    var storedRenames = localStorage.getItem('personalRenames');
    if (storedRenames) {
      personalRenames = JSON.parse(storedRenames);
    }
  } catch (e) {
    // If localStorage fails, start with empty object
    personalRenames = {};
  }
  
  // Function to save personal renames to localStorage
  var savePersonalRenames = function() {
    try {
      localStorage.setItem('personalRenames', JSON.stringify(personalRenames));
    } catch (e) {
      // If localStorage fails, silently continue
    }
  };

  // The seat of this tab is kept in sessionStorage, so that a refresh returns to it and a new tab does not.
  // localStorage also keeps the token of each username, for a player who closed the tab and enters the name again.
  const saveSeat = (seat) => {
    try {
      sessionStorage.setItem('seat', JSON.stringify(seat));
      localStorage.setItem('seatToken:' + seat.username, seat.token);
    } catch (e) {
      // Without storage a refresh loses the seat, but the game works
    }
  };
  
  const loadSeat = () => {
    try {
      return JSON.parse(sessionStorage.getItem('seat')) || {};
    } catch (e) {
      return {};
    }
  };
  
  const forgetSeat = () => {
    try {
      sessionStorage.removeItem('seat');
    } catch (e) {
      // Nothing was stored
    }
  };
  
  // Join the game, or return to the seat that this browser had under the same username
  const joinGame = () => {
    var seat = loadSeat();
    var token = seat.username === username ? seat.token : null;
    try {
      token = token || localStorage.getItem('seatToken:' + username);
    } catch (e) {
      // Join without a token
    }
    socket.emit('add user', username, token);
  };

  // Players who would be in a new game
  const getPresentUsers = () => {
    return connectedUsers.filter(function(user) { return disconnectedUsers.indexOf(user) === -1; });
  };

  // Build an inline icon from the sprite in index.html
  const createIcon = (id) => $('<svg class="icon" aria-hidden="true" focusable="false"><use href="#' + id + '"></use></svg>');

  // Fill the action area. Prompts and buttons both go through here
  const showActionContent = (elements) => {
    // Stop any ongoing animations and immediately show
    $actionButtons.stop(true, true).empty().append(elements);
    $actionButtons.fadeIn(200);
  };

  // Build the question above the buttons. boldText is optional
  const createActionPrompt = (text, boldText) => {
    var $prompt = $('<div class="actionButtonMessage"></div>').text(applyRenamesToString(text));
    if (boldText) {
      $prompt.append($('<strong>').text(applyRenamesToString(boldText)));
    }
    return $prompt;
  };

  // Show only a line of text, while the player has to do something else than press a button
  const showActionMessage = (message) => {
    showActionContent(createActionPrompt(message));
  };

  // Action buttons management
  // button.class sets the look: isApprove, isGood, isBad, isLady, isPrimary or isQuiet.
  // prompt is an optional element from createActionPrompt
  const showActionButtons = (buttons, prompt) => {
    var $row = $('<div class="actionButtonRow"></div>');
    
    buttons.forEach(function(button) {
      var $button = $('<button type="button" class="actionButton">')
        .text(button.text)
        .addClass(button.class || (button.color ? '' : 'isPrimary'));
      if (button.color) {
        $button.css('backgroundColor', button.color);
      }
      $button.on('click', button.handler);
      $row.append($button);
    });
    
    showActionContent([prompt, $row]);
  };

  const hideActionButtons = () => {
    // Stop any ongoing animations and immediately hide
    $actionButtons.stop(true, true).fadeOut(200, function() {
      $(this).empty();
    });
  };

  // Stop offering the Agitator's flip
  const endFlip = () => {
    flipTargets = [];
    pendingFlipTarget = null;
  };

  const updateActionButtons = () => {
    // Show buttons based on current game state
    // (hideActionButtons will be called if no buttons should be shown)
    
    // Agitator flip confirmation
    if (pendingFlipTarget !== null) {
      showActionButtons([
        {
          text: 'Flip vote',
          class: 'isBad',
          handler: function() {
            socket.emit('submit flip', {
              target: pendingFlipTarget
            });
            endFlip();
            updatePlayerCircle();
            hideActionButtons();
            updateActionButtons();
          }
        },
        {
          text: 'Cancel',
          class: 'isQuiet',
          handler: function() {
            pendingFlipTarget = null;
            updatePlayerCircle();
            updateActionButtons(); // Show the quest vote or message again
          }
        }
      ], createActionPrompt('Secretly flip the vote of ', pendingFlipTarget));
      return;
    }
    
    // Quest vote confirmation
    if (isQuestVoting && pendingQuestVote !== null) {
      showActionButtons([
        {
          text: 'Confirm',
          class: 'isPrimary',
          handler: function() {
            socket.emit('submit quest vote', {
              vote: pendingQuestVote
            });
            log('You voted: ' + (pendingQuestVote === 'y' ? 'Success' : 'Fail'), {
              prepend: false,
              tone: 'private'
            });
            pendingQuestVote = null;
            isQuestVoting = false;
            hideActionButtons();
            updateActionButtons(); // An Agitator can still flip a vote
          }
        },
        {
          text: 'Cancel',
          class: 'isQuiet',
          handler: function() {
            pendingQuestVote = null;
            log('Quest vote cancelled. You were selected for quest ' + currentQuestIndex + '. Succeed or Fail?', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show succeed/fail
          }
        }
      ], createActionPrompt('Your quest card: ', pendingQuestVote === 'y' ? 'Success' : 'Fail'));
      return;
    }
    
    // Initial quest vote (succeed/fail)
    if (isQuestVoting && pendingQuestVote === null) {
      showActionButtons([
        {
          text: 'Succeed',
          class: 'isGood',
          handler: function() {
            pendingQuestVote = 'y';
            log('You have selected Success. Confirm?', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show confirm/cancel
          }
        },
        {
          text: 'Fail',
          class: 'isBad',
          handler: function() {
            pendingQuestVote = 'n';
            log('You have selected Fail. Confirm?', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show confirm/cancel
          }
        }
      ].slice(0, canFailQuest ? 2 : 1), createActionPrompt('You are on quest ' + currentQuestIndex + '. ' +
        (!canFailQuest ? 'You have flipped a vote, so you can only Succeed.' :
          flipTargets.length > 0 ? 'Play a card, or choose a team member at the table to flip their vote.' :
          'Play a card in secret.')));
      return;
    }
    
    // Agitator - can choose a player to flip
    if (flipTargets.length > 0) {
      showActionMessage('Choose a team member at the table to flip their vote, or wait');
      return;
    }
    
    // Vote confirmation
    if (isVoting && pendingVote !== null) {
      showActionButtons([
        {
          text: 'Confirm',
          class: 'isPrimary',
          handler: function() {
            socket.emit('submit vote', {
              vote: pendingVote
            });
            log('You voted: ' + (pendingVote === 'y' ? 'Approve' : 'Reject'), {
              prepend: false,
              tone: 'private'
            });
            pendingVote = null;
            isVoting = false;
            hideActionButtons();
          }
        },
        {
          text: 'Cancel',
          class: 'isQuiet',
          handler: function() {
            pendingVote = null;
            log('Vote cancelled. Vote again.', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show approve/reject
          }
        }
      ], createActionPrompt('Your vote: ', pendingVote === 'y' ? 'Approve' : 'Reject'));
      return;
    }
    
    // Initial vote (approve/reject)
    if (isVoting && pendingVote === null) {
      showActionButtons([
        {
          text: 'Approve',
          class: 'isApprove',
          handler: function() {
            pendingVote = 'y';
            log('You selected: Approve. Confirm?', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show confirm/cancel
          }
        },
        {
          text: 'Reject',
          class: 'isBad',
          handler: function() {
            pendingVote = 'n';
            log('You selected: Reject. Confirm?', {
              prepend: false
            });
            updateActionButtons(); // Refresh buttons to show confirm/cancel
          }
        }
      ], createActionPrompt('Vote on team: ', proposedTeam.join(', ')));
      return;
    }
    
    // Assassin guess confirmation
    if (isAssassinPhase && pendingAssassinGuess !== null) {
      showActionButtons([
        {
          text: 'Confirm Guess',
          class: 'isBad',
          handler: function() {
            socket.emit('submit assassin guess', {
              guess: pendingAssassinGuess
            });
            log('You guessed: ' + pendingAssassinGuess, {
              prepend: false,
              tone: 'private'
            });
            pendingAssassinGuess = null;
            isAssassinPhase = false;
            hideActionButtons();
            updatePlayerCircle();
          }
        },
        {
          text: 'Cancel',
          class: 'isQuiet',
          handler: function() {
            pendingAssassinGuess = null;
            log('Assassin guess cancelled. Choose a good team player at the table to make your guess.', {
              prepend: false
            });
            updatePlayerCircle();
            updateActionButtons(); // Show message again
          }
        }
      ], createActionPrompt('Your guess: ', pendingAssassinGuess));
      return;
    }
    
    // Assassin phase - waiting for player selection
    if (isAssassinPhase && pendingAssassinGuess === null) {
      // Show message to select a player
      showActionMessage('Choose a good team player at the table to make your guess');
      return;
    }
    
    // Lady of the Lake confirmation
    if (isLadyPhase && pendingLadyTarget !== null) {
      showActionButtons([
        {
          text: 'Confirm',
          class: 'isLady',
          handler: function() {
            socket.emit('submit lady choice', {
              target: pendingLadyTarget
            });
            pendingLadyTarget = null;
            isLadyPhase = false;
            hideActionButtons();
            updatePlayerCircle();
          }
        },
        {
          text: 'Cancel',
          class: 'isQuiet',
          handler: function() {
            pendingLadyTarget = null;
            updatePlayerCircle();
            updateActionButtons(); // Show message again
          }
        }
      ], createActionPrompt('Use the Lady of the Lake on ', pendingLadyTarget));
      return;
    }
    
    // Lady of the Lake - waiting for player selection
    if (isLadyPhase) {
      showActionMessage('Choose a player at the table to use the Lady of the Lake on');
      return;
    }
    
    // Team selection confirmation
    if (isSelectingTeam && username === connectedUsers[0]) {
      if (selectedTeam.length === requiredTeamSize) {
        showActionButtons([
          {
            text: 'Confirm Team',
            class: 'isPrimary',
            handler: function() {
              socket.emit('confirm team', {
                team: selectedTeam
              });
              
              log('Team confirmed: ' + selectedTeam.join(', '), {
                prepend: false
              });
              
              // Reset team selection state
              isSelectingTeam = false;
              selectedTeam = [];
              $('.teamPreview').remove();
              updatePlayerCircle();
              hideActionButtons();
            }
          },
          {
            text: 'Clear Team',
            class: 'isQuiet',
            handler: function() {
              // Start the selection again. The server does not repeat its request
              selectedTeam = [];
              updateTeamPreview();
              updatePlayerCircle();
              updateActionButtons();
            }
          }
        ]);
      } else {
        // Show message that team is incomplete
        var remaining = requiredTeamSize - selectedTeam.length;
        showActionMessage('You lead quest ' + currentQuestIndex + '. Select ' + remaining + ' more player' + (remaining === 1 ? '' : 's') + ' at the table');
      }
      return;
    }
    
    // If we reach here, no buttons should be shown
    hideActionButtons();
  };

  // Build a player's shield: their colour and pattern with the first letters of their name
  const createShield = (user, displayName) => {
    var pattern = SHIELD_PATTERNS[getUsernameHash(user) % SHIELD_PATTERNS.length];
    var $shield = $('<span class="shield" aria-hidden="true">' +
      '<svg viewBox="0 0 48 56" focusable="false">' +
      '<path class="shieldField" d="' + SHIELD_OUTLINE + '"/>' +
      '<path class="shieldPattern" d="' + pattern + '"/>' +
      '<path class="shieldEdge" d="' + SHIELD_OUTLINE + '"/>' +
      '</svg></span>');
    return $shield.append($('<span class="shieldInitials"></span>').text(displayName.slice(0, 2)));
  };

  // Build a round badge for a seat, e.g. createBadge('leaderCrown', createIcon('iconCrown'), 'Leader')
  const createBadge = (className, content, label) => {
    return $('<span class="badge"></span>').addClass(className).attr('title', label).append(content);
  };

  // Draw the table top, with a line between each pair of neighbours
  const getAssassinNotice = (assassin) => {
    return { title: 'Assassin’s guess', detail: applyPersonalRename(assassin) + ' is choosing' };
  };

  const createTableTop = (numSeats) => {
    var lines = '';
    for (var i = 0; i < numSeats && numSeats > 1; i++) {
      var angle = (-90 + (360 / numSeats) * (i + 0.5)) * (Math.PI / 180);
      lines += 'M100 100L' + (100 + 88 * Math.cos(angle)).toFixed(1) + ' ' + (100 + 88 * Math.sin(angle)).toFixed(1);
    }
    return $('<svg class="tableTop" viewBox="0 0 200 200" preserveAspectRatio="none" aria-hidden="true" focusable="false">' +
      '<circle class="tableRim" cx="100" cy="100" r="99"/>' +
      '<circle class="tableWood" cx="100" cy="100" r="93"/>' +
      '<circle class="tableInlay" cx="100" cy="100" r="88"/>' +
      '<path class="tableLines" d="' + lines + '"/>' +
      '<circle class="tableHub" cx="100" cy="100" r="52"/>' +
      '</svg>');
  };

  // Describe the current state in the middle of the table
  const createTableCentre = () => {
    var numPlayers = connectedUsers.length - watchingUsers.length;
    var title, details;
    if (tableNotice) {
      title = tableNotice.title;
      details = [tableNotice.detail];
    } else if (!gameInProgress) {
      title = numPlayers + (numPlayers === 1 ? ' player' : ' players');
      details = [numPlayers < 5 ? 'Avalon needs at least 5' : 'Choose roles to begin'];
    } else if (ladyChoosing) {
      title = 'Lady of the Lake';
      details = [applyPersonalRename(ladyHolder) + ' is choosing'];
    } else {
      title = 'Quest ' + currentQuestIndex;
      details = ['Team of ' + getQuestSize(currentQuestIndex, Math.min(Math.max(numPlayers, 5), 10)), 'Vote ' + currentVoteTrack + ' of 5'];
    }
    var $centre = $('<div class="tableCentre"></div>').append($('<div class="tableCentreTitle"></div>').text(title));
    details.forEach(function(detail) {
      $centre.append($('<div class="tableCentreDetail"></div>').text(detail || ''));
    });
    return $centre;
  };

  // Update the player circle visualization
  const updatePlayerCircle = () => {
    // Drawing the seats again would lose the keyboard focus, so remember it
    var focusedUser = $(document.activeElement).closest('.playerCircleItem').data('username');
    
    $playerCircleContainer.empty();
    
    if (connectedUsers.length === 0) {
      return;
    }
    
    var numSeats = connectedUsers.length;
    var $circle = $('<div class="playerCircle"></div>')
      .append(createTableTop(numSeats), createTableCentre());
    $circle[0].style.setProperty('--rows', Math.floor(numSeats / 2) + 1);
    
    // Position players in a circle, starting from top (12 o'clock) and going clockwise.
    // style.css turns these into positions: --x and --y (-1 to 1) for the round table, and
    // --column (-1, 0 or 1) and --row for the narrow one
    connectedUsers.forEach(function(user, index) {
      // Calculate angle: start at -90 degrees (top) and go clockwise
      // -90 degrees = top, 0 degrees = right, 90 degrees = bottom, 180 degrees = left
      var angle = (-90 + (360 / numSeats) * index) * (Math.PI / 180);
      var isMiddle = index === 0 || index * 2 === numSeats;
      
      // Apply personal rename for display
      var displayName = applyPersonalRename(user);
      var isYou = user === username;
      var isAway = disconnectedUsers.indexOf(user) !== -1;
      var isWatching = watchingUsers.indexOf(user) !== -1;
      var labels = [displayName + (isYou ? ' (you)' : '')]; // Read out by screen readers
      
      // Create player item
      var $playerItem = $('<button type="button" class="playerCircleItem"></button>')
        .append(createShield(user, displayName))
        .append($('<span class="seatName"></span>').text(displayName))
        .toggleClass('isYou', isYou)
        .toggleClass('disconnected', isAway)
        .data('username', user);
      if (isYou) {
        $playerItem.find('.seatName').append('<span class="seatYou">you</span>');
      }
      if (isAway || isWatching) {
        $playerItem.find('.seatName').append($('<span class="seatNote"></span>').text(isAway ? 'away' : 'watching'));
        labels.push(isAway ? 'disconnected' : 'watching until the next game');
      }
      
      var seatStyle = $playerItem[0].style;
      seatStyle.setProperty('--x', Math.cos(angle).toFixed(4));
      seatStyle.setProperty('--y', Math.sin(angle).toFixed(4));
      seatStyle.setProperty('--column', isMiddle ? 0 : (index * 2 < numSeats ? 1 : -1));
      seatStyle.setProperty('--row', index * 2 <= numSeats ? index : numSeats - index);
      seatStyle.setProperty('--seat-color', getUsernameColor(user));
      
      // Add right-click handler for renaming
      $playerItem.on('contextmenu', function(e) {
        e.preventDefault();
        e.stopPropagation();
        showRenamePrompt(user, displayName);
      });
      
      // Ring the players on the proposed team
      if (proposedTeam.indexOf(user) !== -1) {
        $playerItem.addClass('onTeam');
        labels.push('on the proposed team');
      }
      
      // Make clickable if user is leader and team selection is active
      if (isSelectingTeam && username === connectedUsers[0] && !isWatching) {
        // Check if this player is selected
        var isSelected = selectedTeam.indexOf(user) !== -1;
        $playerItem.addClass('clickable').toggleClass('selected', isSelected).attr('aria-pressed', isSelected);
        
        // Add click handler to toggle selection
        $playerItem.on('click', function() {
          var clickedUser = $(this).data('username');
          var index = selectedTeam.indexOf(clickedUser);
          
          if (index === -1) {
            // Add to selection if not already selected and under size limit
            if (selectedTeam.length < requiredTeamSize) {
              selectedTeam.push(clickedUser);
            }
          } else {
            // Remove from selection
            selectedTeam.splice(index, 1);
          }
          var isNowSelected = selectedTeam.indexOf(clickedUser) !== -1;
          $(this).toggleClass('selected', isNowSelected).attr('aria-pressed', isNowSelected);
          
          // Update preview
          updateTeamPreview();
          
          // Update action buttons
          updateActionButtons();
        });
      }
      
      // Make clickable if assassin phase is active (only when no guess is pending)
      // Only make good team players clickable
      if (isAssassinPhase && pendingAssassinGuess === null && goodTeamPlayers.indexOf(user) !== -1) {
        $playerItem.addClass('clickable');
        
        // Add click handler for assassin guess
        $playerItem.on('click', function() {
          var clickedUser = $(this).data('username');
          
          // Validate that clicked player is on good team
          if (goodTeamPlayers.indexOf(clickedUser) === -1) {
            log('You can only guess players on the good team.', {
              prepend: false,
              tone: 'error'
            });
            return;
          }
          
          // Only allow clicking if no guess is pending
          if (pendingAssassinGuess === null) {
            // Store the guess immediately to prevent multiple selections
            pendingAssassinGuess = clickedUser;
            
            // Immediately disable all click handlers to prevent rapid clicking
            $('.playerCircleItem').off('click').removeClass('clickable');
            
            log('You guessed: ' + clickedUser + '. Confirm?', {
              prepend: false
            });
            
            // Update player circle to show selection
            updatePlayerCircle();
            
            // Show action buttons for confirmation
            updateActionButtons();
          }
        });
      }
      
      // Gray out evil team players during assassin phase
      if (isAssassinPhase && goodTeamPlayers.length > 0 && goodTeamPlayers.indexOf(user) === -1) {
        $playerItem.addClass('ineligible').attr('aria-disabled', true);
      }
      
      // Highlight if this is the pending assassin guess
      if (isAssassinPhase && pendingAssassinGuess === user) {
        $playerItem.addClass('selected isTarget');
        labels.push('selected');
      }
      
      // Let the Lady of the Lake holder choose an eligible player
      if (isLadyPhase) {
        if (ladyEligiblePlayers.indexOf(user) === -1) {
          $playerItem.addClass('ineligible').attr('aria-disabled', true);
        } else if (pendingLadyTarget === user) {
          $playerItem.addClass('selected');
          labels.push('selected');
        } else if (pendingLadyTarget === null) {
          $playerItem.addClass('clickable');
          $playerItem.on('click', function() {
            pendingLadyTarget = user;
            log('Use the Lady of the Lake on ' + user + '? Confirm?', {
              prepend: false
            });
            updatePlayerCircle();
            updateActionButtons();
          });
        }
      }
      
      // Let an Agitator choose a team member
      if (flipTargets.indexOf(user) !== -1) {
        if (pendingFlipTarget === user) {
          $playerItem.addClass('selected');
          labels.push('selected');
        } else {
          $playerItem.addClass('clickable');
          $playerItem.on('click', function() {
            pendingFlipTarget = user;
            updatePlayerCircle();
            updateActionButtons();
          });
        }
      }
      
      // Mark the Lady of the Lake holder
      if (user === ladyHolder) {
        $playerItem.append(createBadge('ladyMarker', '🧜‍♀️', 'Holds the Lady of the Lake'));
        labels.push('holds the Lady of the Lake');
      }
      
      // Add crown symbol over the first player (leader)
      if (index === 0) {
        $playerItem.append(createBadge('leaderCrown', createIcon('iconCrown'), 'Leader'));
        labels.push('leader');
      }
      
      // Add hammer symbol over the player who will be leader on vote 5
      // Leader rotates after each vote, so vote 5 leader is at index (5 - currentVoteTrack) % numPlayers
      if (currentVoteTrack < 5) {
        var votesUntilVote5 = 5 - currentVoteTrack;
        var vote5LeaderIndex = votesUntilVote5 % (connectedUsers.length - watchingUsers.length);
        if (index === vote5LeaderIndex) {
          $playerItem.append(createBadge('leaderHammer', createIcon('iconHammer'), 'Leader on vote 5'));
          labels.push('leader on vote 5');
        }
      }
      
      $playerItem.attr('aria-label', labels.join(', ')).attr('title', 'Right-click to rename ' + displayName);
      $circle.append($playerItem);
    });
    
    $playerCircleContainer.append($circle);
    
    if (focusedUser) {
      findSeat(focusedUser).focus();
    }
  };

  // Find a player's seat at the table
  const findSeat = (user) => {
    return $('.playerCircleItem').filter(function() {
      return $(this).data('username') === user;
    });
  };

  // Get quest size based on quest index and number of players
  const getQuestSize = (questIndex, numPlayers) => {
    var questSize = {
      '1,5': 2, '1,6': 2, '1,7': 2, '1,8': 3, '1,9': 3, '1,10': 3,
      '2,5': 3, '2,6': 3, '2,7': 3, '2,8': 4, '2,9': 4, '2,10': 4,
      '3,5': 2, '3,6': 4, '3,7': 3, '3,8': 4, '3,9': 4, '3,10': 4,
      '4,5': 3, '4,6': 3, '4,7': 4, '4,8': 5, '4,9': 5, '4,10': 5,
      '5,5': 3, '5,6': 4, '5,7': 4, '5,8': 5, '5,9': 5, '5,10': 5,
    };
    var key = questIndex + ',' + numPlayers;
    return questSize[key] || 0;
  };

  // Generate tooltip text for a quest tile
  const getQuestTooltip = (questIndex) => {
    var tooltipParts = [];
    
    // Add vote history
    if (voteHistory[questIndex] && voteHistory[questIndex].length > 0) {
      voteHistory[questIndex].forEach(function(vote, index) {
        tooltipParts.push('Vote ' + vote.voteTrack + ':');
        // Apply personal renames to team members
        var renamedTeam = vote.team.length > 0 ? vote.team.map(function(member) {
          return applyPersonalRename(member);
        }).join(', ') : 'None';
        tooltipParts.push('  Team: ' + renamedTeam);
        tooltipParts.push('  Leader: ' + (vote.leader ? applyPersonalRename(vote.leader) : 'None'));
        if (vote.approveVoters.length > 0) {
          var renamedApproveVoters = vote.approveVoters.map(function(voter) {
            return applyPersonalRename(voter);
          }).join(', ');
          tooltipParts.push('  Approve: ' + renamedApproveVoters + ' (' + vote.approveCount + ')');
        }
        if (vote.rejectVoters.length > 0) {
          var renamedRejectVoters = vote.rejectVoters.map(function(voter) {
            return applyPersonalRename(voter);
          }).join(', ');
          tooltipParts.push('  Reject: ' + renamedRejectVoters + ' (' + vote.rejectCount + ')');
        }
        tooltipParts.push('  Result: ' + (vote.approved ? 'APPROVED' : 'REJECTED'));
      });
    }
    
    // Add mission result
    if (questMissionHistory[questIndex]) {
      var mission = questMissionHistory[questIndex];
      // Add newline before Mission Result if there's vote history above
      if (tooltipParts.length > 0) {
        tooltipParts.push('\nMission Result:');
      } else {
        tooltipParts.push('Mission Result:');
      }
      // Apply personal renames to mission team members
      var renamedMissionTeam = mission.team.length > 0 ? mission.team.map(function(member) {
        return applyPersonalRename(member);
      }).join(', ') : 'None';
      tooltipParts.push('  Team: ' + renamedMissionTeam);
      tooltipParts.push('  Success: ' + mission.successCount);
      tooltipParts.push('  Fail: ' + mission.failCount);
      tooltipParts.push('  Outcome: ' + (mission.questSucceeded ? 'SUCCESS' : 'FAIL'));
    } else if (questResults[questIndex]) {
      // If we have a result but no detailed history, show at least the outcome
      // Add newline before Mission Result if there's vote history above
      if (tooltipParts.length > 0) {
        tooltipParts.push('\nMission Result:');
      } else {
        tooltipParts.push('Mission Result:');
      }
      tooltipParts.push('  Outcome: ' + (questResults[questIndex] === 'success' ? 'SUCCESS' : 'FAIL'));
    }
    
    return tooltipParts.join('\n');
  };

  // Attach a tooltip that opens on hover, focus or tap, and always fits in the window
  const attachTooltip = ($target, $tooltip) => {
    var show = function() {
      var target = $target[0].getBoundingClientRect();
      var width = Math.min(320, window.innerWidth - 24);
      var left = target.left + target.width / 2 - width / 2;
      var top = target.bottom + 8;
      $tooltip.css({
        left: Math.max(12, Math.min(left, window.innerWidth - width - 12)),
        top: top,
        width: width,
        maxHeight: window.innerHeight - top - 12
      }).addClass('isOpen');
    };
    var hide = function() {
      $tooltip.removeClass('isOpen');
    };
    $target.addClass('hasTooltip').attr('tabindex', 0).append($tooltip)
      .on('mouseenter focus', show)
      .on('mouseleave blur', hide)
      .on('keydown', function(e) {
        if (e.which === 27) { // Escape
          hide();
        }
      });
  };

  // Initialize quest tokens
  const initializeQuestTokens = () => {
    $questTokensContainer.empty();
    
    var numPlayers = connectedUsers.length - watchingUsers.length;
    if (numPlayers < 5) {
      numPlayers = 5; // Default to minimum
    } else if (numPlayers > 10) {
      numPlayers = 10; // Cap at maximum
    }
    
    var $questTokens = $('<div class="questTokens"></div>');
    
    // Create 5 quest tokens
    for (var i = 1; i <= 5; i++) {
      var questSize = getQuestSize(i, numPlayers);
      
      var $questToken = $('<div class="questToken"></div>');
      
      // Add quest label at the top
      var $questLabel = $('<div class="questTokenLabel">Quest ' + i + '</div>');
      $questToken.append($questLabel);
      
      // Add quest size number in the middle, and what it means underneath
      var $questSize = $('<div class="questTokenSize">' + questSize + '</div>');
      var $questNote = $('<div class="questTokenNote">' + questSize + ' players</div>');
      $questToken.append($questSize, $questNote);
      
      // Add active marker based on currentQuestIndex
      if (i === currentQuestIndex) {
        $questToken.addClass('active').attr('aria-current', 'step');
        var $marker = $('<div class="questTokenMarker"></div>');
        $questToken.append($marker);
      }
      
      // Show the Lancelot card drawn for this quest
      var lancelotCard = lancelotCards[i];
      if (lancelotCard) {
        $('<div class="lancelotCard"></div>')
          .toggleClass('switch', lancelotCard === 'switch')
          .text(lancelotCard === 'switch' ? '⇄' : '=')
          .attr('title', lancelotCard === 'switch' ? 'The Lancelots swapped teams' : 'The Lancelots did not swap teams')
          .appendTo($questToken);
      }
      
      // Add success/fail styling based on quest results
      if (questResults[i] === 'success') {
        $questToken.addClass('success');
        $questSize.empty().append(createIcon('iconGrail'));
        $questNote.text('Success');
      } else if (questResults[i] === 'fail') {
        $questToken.addClass('fail');
        $questSize.empty().append(createIcon('iconFail'));
        $questNote.text('Fail');
      }
      
      // Add custom tooltip with vote and mission history
      var tooltipText = getQuestTooltip(i);
      if (tooltipText && tooltipText.trim() !== '') {
        // Only show tooltip if there's actual history to display
        var $tooltip = $('<div class="questTokenTooltip"></div>')
          .text(tooltipText);
        attachTooltip($questToken, $tooltip);
      }
      
      $questTokens.append($questToken);
    }
    
    $questTokensContainer.append($questTokens);
    
    // Initialize vote track underneath quest tokens
    initializeVoteTrack();
  };

  // Find vote data for a specific vote track number
  const findVoteByTrack = (voteTrackNumber) => {
    // Votes start at 1 again on each quest, so only look at the current one
    var votes = voteHistory[currentQuestIndex] || [];
    for (var i = 0; i < votes.length; i++) {
      if (votes[i].voteTrack === voteTrackNumber) {
        return votes[i];
      }
    }
    return null;
  };

  // Generate tooltip text for a vote track tile
  const getVoteTrackTooltip = (voteTrackNumber) => {
    var vote = findVoteByTrack(voteTrackNumber);
    if (!vote) {
      return null;
    }
    
    var tooltipParts = [];
    // Apply personal renames to team members
    var renamedTeam = vote.team.length > 0 ? vote.team.map(function(member) {
      return applyPersonalRename(member);
    }).join(', ') : 'None';
    tooltipParts.push('Team: ' + renamedTeam);
    tooltipParts.push('Leader: ' + (vote.leader ? applyPersonalRename(vote.leader) : 'None'));
    if (vote.approveVoters.length > 0) {
      var renamedApproveVoters = vote.approveVoters.map(function(voter) {
        return applyPersonalRename(voter);
      }).join(', ');
      tooltipParts.push('Approve: ' + renamedApproveVoters + ' (' + vote.approveCount + ')');
    }
    if (vote.rejectVoters.length > 0) {
      var renamedRejectVoters = vote.rejectVoters.map(function(voter) {
        return applyPersonalRename(voter);
      }).join(', ');
      tooltipParts.push('Reject: ' + renamedRejectVoters + ' (' + vote.rejectCount + ')');
    }
    tooltipParts.push('Result: ' + (vote.approved ? 'APPROVED' : 'REJECTED'));
    
    return tooltipParts.join('\n');
  };

  // Initialize vote track
  const initializeVoteTrack = () => {
    // Remove existing vote track if any
    $questTokensContainer.find('.voteTrack').remove();
    
    var $voteTrack = $('<div class="voteTrack"></div>');
    var $voteTrackLabel = $('<div class="voteTrackLabel">Vote Track</div>');
    $voteTrack.append($voteTrackLabel);
    
    var $voteTrackTiles = $('<div class="voteTrackTiles"></div>');
    
    // Create 5 vote track tiles
    for (var i = 1; i <= 5; i++) {
      var $voteTile = $('<div class="voteTrackTile"></div>')
        .text(i);
      
      // Add active highlight based on currentVoteTrack
      if (i === currentVoteTrack) {
        $voteTile.addClass('active').attr('aria-current', 'step');
        var $marker = $('<div class="questTokenMarker"></div>');
        $voteTile.append($marker);
      } else if (i < currentVoteTrack) {
        $voteTile.addClass('spent').attr('title', 'Team rejected');
      }
      
      if (i === 5) {
        $voteTile.addClass('last').attr('title', 'If this team is rejected, evil wins');
      }
      
      // Add tooltip if vote data exists for this vote track
      var tooltipText = getVoteTrackTooltip(i);
      if (tooltipText) {
        var $tooltip = $('<div class="voteTrackTileTooltip"></div>')
          .text(tooltipText);
        attachTooltip($voteTile, $tooltip);
      }
      
      $voteTrackTiles.append($voteTile);
    }
    
    $voteTrack.append($voteTrackTiles);
    $questTokensContainer.append($voteTrack);
  };

  // Update quest token to next quest
  const incrementQuestToken = () => {
    // Remove active marker from current quest
    var $currentQuest = $('.questToken.active');
    $currentQuest.removeClass('active');
    $currentQuest.find('.questTokenMarker').remove();
    
    // Move to next quest
    currentQuestIndex++;
    if (currentQuestIndex <= 5) {
      var $nextQuest = $('.questToken').eq(currentQuestIndex - 1);
      $nextQuest.addClass('active');
      var $marker = $('<div class="questTokenMarker"></div>');
      $nextQuest.append($marker);
    }
  };

  // Update vote track to next vote
  const incrementVoteTrack = () => {
    currentVoteTrack++;
    if (currentVoteTrack <= 5) {
      initializeVoteTrack();
    }
  };

  // Rotate leader to next player (server handles this, just update display)
  const rotateLeader = () => {
    // Server will send updated user list, so we just wait for it
    // The updatePlayerCircle will be called when user list is received
  };

  // Request team selection from leader
  const requestTeamSelection = (questIndex, requiredTeamSizeFromServer) => {
    if (connectedUsers.length === 0) return;
    
    var leader = connectedUsers[0];
    
    // Use server-provided team size (single source of truth)
    // Fall back to client calculation only if server didn't provide it (backward compatibility)
    var questSize;
    if (requiredTeamSizeFromServer !== undefined) {
      questSize = requiredTeamSizeFromServer;
    } else {
      var numPlayers = connectedUsers.length - watchingUsers.length;
      if (numPlayers < 5) numPlayers = 5;
      if (numPlayers > 10) numPlayers = 10;
      questSize = getQuestSize(questIndex, numPlayers);
    }
    
    // Only activate for the leader
    if (username === leader) {
      // Prevent duplicate requests for the same quest
      if (isSelectingTeam && currentQuestIndex === questIndex) {
        return;
      }
      
      currentQuestIndex = questIndex;
      requiredTeamSize = questSize;
      isSelectingTeam = true;
      selectedTeam = [];
      
      // Send private message to leader
      log('You are the leader. Select a team of ' + questSize + ' players for Quest ' + questIndex + '. Select them at the table, then confirm.', {
        prepend: false,
        tone: 'private'
      });
      
      // Update player circle to make tiles clickable
      updatePlayerCircle();
      
      // Show initial preview
      updateTeamPreview();
      
      // Show action buttons
      updateActionButtons();
    }
  };

  // Update team selection preview
  const updateTeamPreview = () => {
    // Remove existing preview
    $('.teamPreview').remove();
    
    if (!isSelectingTeam || username !== connectedUsers[0]) {
      return;
    }
    
    var previewText = 'Selected team (' + selectedTeam.length + '/' + requiredTeamSize + '): ';
    if (selectedTeam.length === 0) {
      previewText += 'None';
    } else {
      // Apply personal renames to team member names
      var renamedTeam = selectedTeam.map(function(member) {
        return applyPersonalRename(member);
      });
      previewText += renamedTeam.join(', ');
    }
    
    $('<div class="teamPreview"></div>').text(previewText).insertBefore($actionButtons);
  };

  // Check if two roles can be held by the same player (keep in sync with index.js)
  const canChainRoles = (roleA, roleB) => {
    if (roleA === roleB) return false;
    if (unchainableRoles.includes(roleA) || unchainableRoles.includes(roleB)) return false;
    if (evilRoles.includes(roleA) !== evilRoles.includes(roleB)) return false;
    // Tristan and Isolde each exist to know the other
    return !(['Tristan', 'Isolde'].includes(roleA) && ['Tristan', 'Isolde'].includes(roleB));
  };

  // Get the roles that can be held together with all of the given roles
  const getChainableRoles = (roles) => {
    return availableRoles.filter(function(role) {
      return roles.every(function(other) { return canChainRoles(role, other); });
    });
  };

  // Track open dropdowns to prevent interruption during collaboration
  var openDropdowns = {}; // {username_roleSetIndex_position: true}
  
  // Update the role assignment UI
  const updateRoleAssignmentUI = () => {
    // Save the state of all open/focused dropdowns before clearing
    var savedDropdownStates = {};
    var $allSelects = $('#playerRoles select');
    
    $allSelects.each(function() {
      var $select = $(this);
      var username = $select.attr('data-username');
      var roleSetIndex = parseInt($select.attr('data-role-set-index'));
      var position = parseInt($select.attr('data-position'));
      var key = username + '_' + roleSetIndex + '_' + position;
      
      // Check if this dropdown is currently open (focused or has mouse over)
      var isFocused = document.activeElement === this;
      var isOpen = isFocused || openDropdowns[key];
      
      if (isOpen) {
        savedDropdownStates[key] = {
          username: username,
          roleSetIndex: roleSetIndex,
          value: $select.val(),
          isFocused: isFocused
        };
        // Keep it marked as open
        openDropdowns[key] = true;
      }
    });
    
    $playerRoles.empty();
    
    // Create a row for each role set
    roleSets.forEach(function(roleSet, roleSetIndex) {
      var $roleSet = $('<section class="roleSet"></section>').attr('aria-label', 'Role set ' + (roleSetIndex + 1));
      var $roleSetHeader = $('<div class="roleSetHeader"></div>')
        .append($('<span class="roleSetTitle"></span>').text('Role set ' + (roleSetIndex + 1)))
        .append($('<span class="roleSetSummary"></span>').text(getRoleSetSummary(roleSet)))
        .appendTo($roleSet);
      var $roleSetRow = $('<div class="roleSetRow"></div>').appendTo($roleSet);
      
      // Add delete button in the header (only if there's more than one role set)
      if (roleSets.length > 1) {
        var $deleteButton = $('<button type="button" class="deleteRoleSetButton">Delete</button>')
          .attr('data-role-set-index', roleSetIndex)
          .attr('aria-label', 'Delete role set ' + (roleSetIndex + 1));
        
        $deleteButton.on('click', function() {
          var index = parseInt($(this).attr('data-role-set-index'));
          socket.emit('delete role set', {
            roleSetIndex: index
          });
        });
        
        $roleSetHeader.append($deleteButton);
      }
      
      // Create one role slot per present player. Slots are stored under a username, but the
      // roles are shuffled when they are dealt, so don't show whose name a slot is under.
      getPresentUsers().forEach(function(user, slotIndex) {
        var slotName = 'role ' + (slotIndex + 1);
        var $playerItem = $('<div class="playerRoleItem"></div>');
        
        // One dropdown per role in the slot, plus an empty one if another role can be added
        var roles = roleSet[user] || [];
        var dropdownRoles = getChainableRoles(roles).length > 0 ? roles.concat('') : roles;
        
        dropdownRoles.forEach(function(currentRole, position) {
          var isAddControl = position > 0 && currentRole === '';
          var otherRoles = roles.filter(function(role, index) { return index !== position; });
          var $roleSelect = $('<select></select>')
            .attr('data-username', user)
            .attr('data-role-set-index', roleSetIndex)
            .attr('data-position', position)
            .attr('aria-label', (isAddControl ? 'Combine another role with ' + slotName : 'Role ' + (slotIndex + 1)));
        
          // Add empty option
          $('<option></option>').attr('value', '').text(isAddControl ? '+' : 'No role').appendTo($roleSelect);
        
          // Add the available roles that fit with the other roles in this slot
          getChainableRoles(otherRoles).forEach(function(role) {
            var $option = $('<option></option>')
              .attr('value', role)
              .text(role)
              .attr('title', roleDescriptions[role] || '');
            // Mark as selected if this role is already selected for this user in this role set
            if (currentRole === role) {
              $option.attr('selected', 'selected');
            }
            $option.appendTo($roleSelect);
          });
        
          // Set initial title based on selected role
          if (isAddControl) {
            $roleSelect.addClass('addChainedRole').attr('title', 'Chain another role to this one');
          } else if (currentRole && roleDescriptions[currentRole]) {
            $roleSelect.attr('title', roleDescriptions[currentRole]);
          }
        
          // Track dropdown open/close state
          var dropdownKey = user + '_' + roleSetIndex + '_' + position;
        
          // Handle dropdown focus - mark as open
          $roleSelect.on('focus', function() {
            openDropdowns[dropdownKey] = true;
          });
        
          // Handle dropdown blur - mark as closed after a short delay
          // This delay allows for clicks on options to register
          $roleSelect.on('blur', function() {
            setTimeout(function() {
              // Only mark as closed if it's not focused again
              if (document.activeElement !== $roleSelect[0]) {
                openDropdowns[dropdownKey] = false;
              }
            }, 200);
          });
        
          // Handle dropdown change - sync with server
          $roleSelect.on('change', function() {
            var selectedRole = $(this).val();
            var username = $(this).attr('data-username');
            var index = parseInt($(this).attr('data-role-set-index'));
          
            // Update title attribute with role description
            if (selectedRole && roleDescriptions[selectedRole]) {
              $(this).attr('title', roleDescriptions[selectedRole]);
            } else {
              $(this).attr('title', '');
            }
          
            // Emit change to server
            socket.emit('role selection changed', {
              roleSetIndex: index,
              username: username,
              position: position,
              role: selectedRole || ''
            });
          });
        
          var $slotRole = $('<div class="slotRole"></div>').toggleClass('isAdd', isAddControl).append($roleSelect).appendTo($playerItem);
        
          // Add a button to remove a chained role
          if (position > 0 && !isAddControl) {
            $('<button type="button" class="removeChainedRole">×</button>')
              .attr('title', 'Remove ' + currentRole)
              .attr('aria-label', 'Remove ' + currentRole + ' from ' + slotName)
              .on('click', function() {
                socket.emit('role selection changed', {
                  roleSetIndex: roleSetIndex,
                  username: user,
                  position: position,
                  role: ''
                });
              })
              .appendTo($slotRole);
          }
        
          // Restore state if this dropdown was previously open
          var savedState = savedDropdownStates[dropdownKey];
          if (savedState) {
            var serverValue = currentRole;
          
            // If the dropdown was open, preserve its value unless server changed it
            if (savedState.isFocused) {
              // If server value matches what user was selecting, keep it
              // Otherwise, use server value (another user changed it)
              if (savedState.value === serverValue) {
                $roleSelect.val(savedState.value);
              } else {
                // Server value changed - update it but try to preserve focus
                $roleSelect.val(serverValue);
              }
              // Restore focus after a brief delay to ensure DOM is ready
              setTimeout(function() {
                $roleSelect.focus();
              }, 0);
            } else if (openDropdowns[dropdownKey]) {
              // Dropdown was marked as open but not focused - preserve value
              if (savedState.value === serverValue) {
                $roleSelect.val(savedState.value);
              } else {
                $roleSelect.val(serverValue);
              }
            } else {
              // Dropdown wasn't open - use server value
              $roleSelect.val(serverValue);
            }
          } else {
            // No saved state - use server value
            var serverValue = currentRole;
            $roleSelect.val(serverValue);
          }
        });
        
        $roleSetRow.append($playerItem);
      });
      
      $playerRoles.append($roleSet);
    });
    
    // Add "Add Role Set" button and checkbox after the last role set row
    var $addRoleSetContainer = $('<div class="addRoleSetContainer"></div>');
    
    var $addRoleSetButton = $('<button type="button" class="addRoleSetButton" id="addRoleSetButton">Add Role Set</button>');
    $addRoleSetButton.on('click', function() {
      // Check if prefill is enabled and there are remaining suggested sets
      var shouldPrefill = prefillSuggested && suggestedRoleSetIndex < suggestedRoleSets.length;
      var prefillData = null;
      
      var presentUsers = getPresentUsers();
      if (shouldPrefill && presentUsers.length >= 5) {
        // Get the next suggested role set
        var suggestedRoles = suggestedRoleSets[suggestedRoleSetIndex];
        // Map roles to first 5 connected users
        prefillData = {};
        for (var i = 0; i < 5 && i < presentUsers.length; i++) {
          prefillData[presentUsers[i]] = suggestedRoles[i];
        }
        suggestedRoleSetIndex++; // Move to next suggested set
      }
      
      socket.emit('add role set', {
        prefill: prefillData
      });
    });
    $addRoleSetContainer.append($addRoleSetButton);
    
    // Add checkbox for "Prefill Suggested"
    var $prefillCheckbox = $('<input type="checkbox" id="prefillSuggestedCheckbox">');
    
    // Check if there are remaining suggested role sets and at least 5 players
    var hasRemainingSuggestions = suggestedRoleSetIndex < suggestedRoleSets.length && getPresentUsers().length >= 5;
    
    // If no remaining suggestions, disable and uncheck
    if (!hasRemainingSuggestions) {
      prefillSuggested = false;
    }
    
    $prefillCheckbox.prop('checked', prefillSuggested);
    $prefillCheckbox.prop('disabled', !hasRemainingSuggestions);
    
    $prefillCheckbox.on('change', function() {
      if (!$(this).prop('disabled')) {
        prefillSuggested = $(this).prop('checked');
      }
    });
    
    var $prefillLabel = $('<label for="prefillSuggestedCheckbox">Prefill suggested roles</label>');
    var $prefillContainer = $('<span class="prefillSuggestedContainer"></span>');
    
    // Add disabled class if no remaining suggestions
    if (!hasRemainingSuggestions) {
      $prefillContainer.addClass('disabled');
    }
    
    $prefillContainer.append($prefillCheckbox);
    $prefillContainer.append($prefillLabel);
    $addRoleSetContainer.append($prefillContainer);
    
    $playerRoles.append($addRoleSetContainer);
    updateRoleAssignmentSummary();
  }

  // Describe a role set, e.g. "4 of 5 roles: 3 good, 1 evil"
  const getRoleSetSummary = (roleSet) => {
    var slots = getPresentUsers().map(function(user) {
      return [].concat(roleSet[user] || []);
    }).filter(function(roles) { return roles.length > 0; });
    var numEvil = slots.filter(function(roles) { return evilRoles.includes(roles[0]); }).length;
    var summary = slots.length + ' of ' + getPresentUsers().length + ' roles';
    return slots.length === 0 ? summary : summary + ': ' + (slots.length - numEvil) + ' good, ' + numEvil + ' evil';
  };

  // Show the chosen options in the setup header, so they can be read while it is collapsed
  const updateRoleAssignmentSummary = () => {
    var parts = [roleSets.length === 1 ? '1 role set' : roleSets.length + ' role sets'];
    if ($ladyCheckbox.prop('checked')) {
      parts.push('Lady of the Lake');
    }
    $('#roleAssignmentSummary').text(parts.join(', '));
  };

  // Show a problem with the roles in the log and next to the button
  const showRoleAssignmentError = (message) => {
    log(message, {
      prepend: false,
      tone: 'error'
    });
    $roleAssignmentError.text(applyRenamesToString(message));
  };

  // Handle Lady of the Lake checkbox - sync with server
  $ladyCheckbox.on('change', function() {
    socket.emit('lady option changed', {
      enabled: $(this).prop('checked')
    });
  });

  // Handle assign button click
  $assignButton.on('click', () => {
    var presentUsers = getPresentUsers();
    $roleAssignmentError.text('');
    
    // Filter out empty role sets
    var validRoleSets = roleSets.filter(function(roleSet) {
      return presentUsers.some(function(user) {
        return roleSet[user] && roleSet[user] !== '';
      });
    });
    
    if (validRoleSets.length === 0) {
      showRoleAssignmentError('Please select at least one role in at least one role set');
      return;
    }
    
    // Every player needs a role in each role set that is in use
    var missing = [];
    roleSets.forEach(function(roleSet, index) {
      var emptyCount = presentUsers.filter(function(user) { return !roleSet[user]; }).length;
      if (emptyCount > 0 && validRoleSets.includes(roleSet)) {
        missing.push(emptyCount + (roleSets.length > 1 ? ' in role set ' + (index + 1) : ''));
      }
    });
    if (missing.length > 0) {
      showRoleAssignmentError('Every player needs a role. Roles still to choose: ' + missing.join(', '));
      return;
    }
    
    // The Lancelots swap teams with each other, so a role set needs one of each or neither
    var hasUnpairedLancelot = validRoleSets.some(function(roleSet) {
      var roles = presentUsers.map(function(user) { return roleSet[user]; }).flat();
      var goodCount = roles.filter(function(role) { return role === 'Good Lancelot'; }).length;
      var evilCount = roles.filter(function(role) { return role === 'Evil Lancelot'; }).length;
      return goodCount !== evilCount || goodCount > 1;
    });
    if (hasUnpairedLancelot) {
      showRoleAssignmentError('Good Lancelot and Evil Lancelot must be in the game together, one of each.');
      return;
    }
    
    // Randomly select one role set uniformly
    var selectedRoleSetIndex = Math.floor(Math.random() * validRoleSets.length);
    var selectedRoleSet = validRoleSets[selectedRoleSetIndex];
    
    // Collect all selected roles from the randomly selected role set (duplicates allowed)
    var selectedRoles = [];
    
    presentUsers.forEach(function(user) {
      if (selectedRoleSet[user] && selectedRoleSet[user] !== '') {
        selectedRoles.push(selectedRoleSet[user]);
      }
    });
    
    if (selectedRoles.length === 0) {
      showRoleAssignmentError('Please select at least one role');
      return;
    }
    
    
    // Send selected roles to server for random distribution
    socket.emit('assign roles', {
      selectedRoles: selectedRoles,
      players: presentUsers
    });
    
    // After roles are assigned, automatically request team selection for quest 1
    firstTeamTimer = setTimeout(function() {
      socket.emit('start team selection', {
        questIndex: 1
      });
    }, 1000); // Small delay to ensure roles are assigned first
  });

  // Show how many players are in the game
  const addParticipantsMessage = (data) => {
    $('#playerCount').text(data.numUsers === 1 ? '1 player' : data.numUsers + ' players');
  }

  // Sets username (no longer handles game actions - those use buttons)
  const setUsername = () => {
    username = cleanInput($usernameInput.val().trim());

    // If the username is valid
    if (username) {
      // Tell the server your username (don't fade out yet - wait for confirmation)
      joinGame();
    }
  }

  // Helper to apply personal renames to a string that may contain usernames
  const applyRenamesToString = (str) => {
    if (!str || typeof str !== 'string') {
      return str;
    }
    var result = str;
    // Replace all usernames in the string with their renamed versions
    Object.keys(personalRenames).forEach(function(originalName) {
      // Use word boundaries to match whole usernames only
      var regex = new RegExp('\\b' + originalName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
      result = result.replace(regex, personalRenames[originalName]);
    });
    return result;
  }

  // Log a message
    const log = (message, options) => {
    // Apply personal renames to the message string
    var processedMessage = applyRenamesToString(message);
    var $el = $('<li>').addClass('log').text(processedMessage);
    // Append text in bold if specified in options
    if (options && options.boldText) {
      $el.append($('<strong>').text(applyRenamesToString(options.boldText)));
    }
    if (options && options.className) {
      $el.addClass(options.className);
    }
    // tone sets the colour and icon: approve, reject, good, evil, lady, private or error
    if (options && options.tone) {
      $el.addClass('tone-' + options.tone);
    }
    // Apply color if specified in options
    if (options && options.color) {
      $el.css('color', options.color);
    }
    addMessageElement($el, options);
    return $el;
  }

  // Remove the highlight from the most recent team proposal (it stays bold)
  const clearProposalHighlight = () => {
    $('.messages .current-proposal').removeClass('current-proposal');
  }

  // Whether votes have been logged since the last separator
  var hasUnseparatedVotes = false;

  // Draw a full-width line in the message list
  const addSeparator = () => {
    addMessageElement($('<li class="logSeparator"></li>'));
    hasUnseparatedVotes = false;
  }

  // Update waiting status message
  const updateWaitingStatus = (data) => {
    // Remove any existing waiting status messages
    $('.waiting-status-message').remove();
    
    if (data.waitingOn && data.waitingOn.length > 0) {
      // Apply personal renames to waiting players
      var renamedWaiting = data.waitingOn.map(function(player) {
        return applyPersonalRename(player) + (disconnectedUsers.indexOf(player) === -1 ? '' : ' (disconnected)');
      });
      var message = 'Waiting on ' + renamedWaiting.join(', ');
      
      // Add context-specific text
      if (data.context === 'vote') {
        message += ' to vote';
      } else if (data.context === 'quest vote') {
        message += ' to submit mission vote';
      } else if (data.context === 'team selection') {
        message += ' to propose team';
      } else if (data.context === 'assassin guess') {
        message += ' to guess Merlin';
      } else if (data.context === 'lady of the lake') {
        message += ' to use the Lady of the Lake';
      }
      
      var $waitingMessage = $('<div class="waiting-status-message"></div>')
        .text(message);
      
      $gameStatus.append($waitingMessage);
    }
  }

  // Adds the visual chat message to the message list
  const addChatMessage = (data, options) => {
    // Don't fade the message in if there is an 'X was typing'
    var $typingMessages = getTypingMessages(data);
    options = options || {};
    if ($typingMessages.length !== 0) {
      options.fade = false;
      $typingMessages.remove();
    }

    var displayUsername = applyPersonalRename(data.username);
    var $usernameDiv = $('<span class="username"/>')
      .text(displayUsername)
      .css('color', getUsernameColor(data.username));
    var $messageBodyDiv = $('<span class="messageBody">')
      .text(data.message);

    var typingClass = data.typing ? 'typing' : '';
    var $messageDiv = $('<li class="message"/>')
      .data('username', data.username)
      .addClass(typingClass)
      .append($usernameDiv, $messageBodyDiv);

    addMessageElement($messageDiv, options);
  }

  // Adds the visual chat typing message
  const addChatTyping = (data) => {
    data.typing = true;
    data.message = 'is typing';
    addChatMessage(data);
  }

  // Removes the visual chat typing message
  const removeChatTyping = (data) => {
    getTypingMessages(data).fadeOut(function () {
      $(this).remove();
    });
  }

  // Adds a message element to the messages and scrolls to the bottom
  // el - The element to add as a message
  // options.fade - If the element should fade-in (default = true)
  // options.prepend - If the element should prepend
  //   all other messages (default = false)
  const addMessageElement = (el, options) => {
    var $el = $(el);

    // Setup default options
    if (!options) {
      options = {};
    }
    if (typeof options.fade === 'undefined') {
      options.fade = true;
    }
    if (typeof options.prepend === 'undefined') {
      options.prepend = false;
    }

    // Apply options
    if (options.fade) {
      $el.hide().fadeIn(FADE_TIME);
    }
    if (options.prepend) {
      $messages.prepend($el);
    } else {
      $messages.append($el);
    }
    scrollToLatest();
  }

  // Keep the newest message in view, also when the log changes size
  const scrollToLatest = () => {
    $messages[0].scrollTop = $messages[0].scrollHeight;
  }
  var isAtLatest = true; // False once the player scrolls up to read older messages
  var lastScrollTop = 0;
  $messages.on('scroll', () => {
    var log = $messages[0];
    if (log.scrollHeight - log.scrollTop - log.clientHeight < 40) {
      isAtLatest = true;
    } else if (log.scrollTop < lastScrollTop) {
      isAtLatest = false;
    }
    lastScrollTop = log.scrollTop;
  });
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (isAtLatest) {
        scrollToLatest();
      }
    }).observe($messages[0]);
  }

  // Prevents input from having injected markup
  const cleanInput = (input) => {
    return $('<div/>').text(input).html();
  }

  // Updates the typing event
  const updateTyping = () => {
    if (connected) {
      if (!typing) {
        typing = true;
        socket.emit('typing');
      }
      lastTypingTime = (new Date()).getTime();

      setTimeout(() => {
        var typingTimer = (new Date()).getTime();
        var timeDiff = typingTimer - lastTypingTime;
        if (timeDiff >= TYPING_TIMER_LENGTH && typing) {
          socket.emit('stop typing');
          typing = false;
        }
      }, TYPING_TIMER_LENGTH);
    }
  }

  // Gets the 'X is typing' messages of a user
  const getTypingMessages = (data) => {
    return $('.typing.message').filter(function (i) {
      return $(this).data('username') === data.username;
    });
  }

  // Gets a number from a username, always the same for the same name
  const getUsernameHash = (username) => {
    var hash = 7;
    for (var i = 0; i < username.length; i++) {
       hash = username.charCodeAt(i) + (hash << 5) - hash;
    }
    return Math.abs(hash);
  }

  // Gets the color of a username through our hash function. If players at the table would share
  // a color, the later one in the alphabet takes the next free one, the same in every browser
  const getUsernameColor = (username) => {
    var taken = {};
    var players = connectedUsers.indexOf(username) === -1 ? [username] : connectedUsers.slice().sort();
    for (var i = 0; i < players.length; i++) {
      var index = getUsernameHash(players[i]) % COLORS.length;
      while (taken[index] && i < COLORS.length) {
        index = (index + 1) % COLORS.length;
      }
      if (players[i] === username) {
        return COLORS[index];
      }
      taken[index] = true;
    }
  }

  // Apply personal rename override if it exists
  const applyPersonalRename = (originalUsername) => {
    if (!originalUsername) {
      return originalUsername;
    }
    // Check if we have a personal rename for this username
    if (personalRenames[originalUsername]) {
      return personalRenames[originalUsername];
    }
    return originalUsername;
  }

  // Show rename prompt dialog
  const showRenamePrompt = (originalUsername, currentDisplayName) => {
    // Remove any existing rename prompt
    $('.renamePromptOverlay').remove();
    
    // Check if there's already a rename for this user
    var hasRename = personalRenames[originalUsername] !== undefined;
    var currentRename = hasRename ? personalRenames[originalUsername] : '';
    
    // Create modal overlay
    var $overlay = $('<div class="renamePromptOverlay"></div>');
    
    // Create dialog
    var $dialog = $('<div class="renamePrompt" role="dialog" aria-modal="true" aria-labelledby="renameTitle"></div>');
    
    // Keep the keyboard focus in the dialog while it is open
    var $page = $('.pages').prop('inert', true);
    var closePrompt = function() {
      $page.prop('inert', false);
      $overlay.remove();
      findSeat(originalUsername).focus();
    };
    
    // Title
    var $title = $('<h2 class="renameTitle" id="renameTitle"></h2>')
      .text('Rename Player');
    $dialog.append($title);
    
    // Original name hint
    var $originalHint = $('<label class="renameHint" for="renameInput"></label>')
      .text('Original name: ' + originalUsername + '. Only you see the new name.');
    $dialog.append($originalHint);
    
    // Input field
    var $input = $('<input type="text" class="renameInput" id="renameInput">')
      .val(currentDisplayName)
      .attr('maxlength', '30');
    $dialog.append($input);
    
    // Error message area
    var $errorMsg = $('<div class="renameError" role="alert"></div>').hide();
    $dialog.append($errorMsg);
    
    // Button container
    var $buttonContainer = $('<div class="renameButtons"></div>');
    
    // Remove button (only if rename exists)
    if (hasRename) {
      var $removeBtn = $('<button type="button" class="renameRemoveBtn">Remove</button>')
        .on('click', function() {
          delete personalRenames[originalUsername];
          savePersonalRenames();
          refreshAllUsernameDisplays();
          closePrompt();
        });
      $buttonContainer.append($removeBtn);
    }
    
    // Cancel button
    var $cancelBtn = $('<button type="button" class="renameCancelBtn">Cancel</button>')
      .on('click', function() {
        closePrompt();
      });
    $buttonContainer.append($cancelBtn);
    
    // Save button
    var $saveBtn = $('<button type="button" class="renameSaveBtn">Save</button>')
      .on('click', function() {
        var newName = $input.val().trim();
        
        // Validation
        if (newName === '') {
          $errorMsg.text('Name cannot be empty').show();
          return;
        }
        
        if (newName.length > 30) {
          $errorMsg.text('Name must be 30 characters or less').show();
          return;
        }
        
        // Check if new name matches original (effectively removing rename)
        if (newName === originalUsername) {
          delete personalRenames[originalUsername];
        } else {
          personalRenames[originalUsername] = newName;
        }
        
        savePersonalRenames();
        refreshAllUsernameDisplays();
        closePrompt();
      });
    $buttonContainer.append($saveBtn);
    
    $dialog.append($buttonContainer);
    $overlay.append($dialog);
    $('body').append($overlay);
    
    // Focus input and select all text
    $input.focus().select();
    
    // Handle Enter key
    $input.on('keydown', function(e) {
      if (e.which === 13) { // Enter
        e.preventDefault();
        $saveBtn.click();
      }
    });
    
    // Handle Escape anywhere in the dialog
    $overlay.on('keydown', function(e) {
      if (e.which === 27) { // Escape
        e.preventDefault();
        closePrompt();
      }
    });
    
    // Close on overlay click
    $overlay.on('click', function(e) {
      if ($(e.target).hasClass('renamePromptOverlay')) {
        closePrompt();
      }
    });
  }
  
  // Refresh all UI elements that display usernames
  const refreshAllUsernameDisplays = () => {
    updatePlayerCircle();
    updateRoleAssignmentUI();
    // Note: Chat messages and log messages are historical and won't be updated
    // But new messages will use the renamed version
  }

  // Keyboard events (only for username input now)

  $window.keydown(event => {
    // Auto-focus the username input when a key is typed (only on login page)
    if (!(event.ctrlKey || event.metaKey || event.altKey) && !username) {
      $usernameInput.focus();
    }
    // When the client hits ENTER on their keyboard (only for username)
    if (event.which === 13 && !username) {
      setUsername();
    }
  });

  // Click events

  // Focus input when clicking anywhere on login page
  $loginPage.click(() => {
    $usernameInput.focus();
  });

  $('#joinButton').on('click', () => {
    // Pressing Enter on the button has already sent the name
    if (!username) {
      setUsername();
    }
  });

  // Collapse button handler
  const setRoleAssignmentCollapsed = function(isCollapsed) {
    if (isCollapsed === roleAssignmentCollapsed) {
      return;
    }
    roleAssignmentCollapsed = isCollapsed;
    var $roleAssignment = $('.roleAssignment');
    $collapseButton.attr('aria-expanded', !isCollapsed);
    if (isCollapsed) {
      $roleAssignmentContent.stop(true, true).slideUp(200, function() {
        // The slim header moves up next to the title once the content is gone
        $roleAssignment.addClass('collapsed');
      });
      $collapseButton.attr('title', 'Expand role selection');
    } else {
      $roleAssignmentContent.stop(true, true).slideDown(200);
      $roleAssignment.removeClass('collapsed');
      $collapseButton.attr('title', 'Collapse role selection');
    }
  };

  const toggleRoleAssignment = function() {
    setRoleAssignmentCollapsed(!roleAssignmentCollapsed);
  };
  
  $collapseButton.on('click', function(e) {
    e.stopPropagation();
    toggleRoleAssignment();
  });
  
  // Make header clickable to toggle as well
  $('.roleAssignmentHeader').on('click', function(e) {
    // Only toggle if clicking on the header itself, not the button (button click is handled separately)
    if ($(e.target).closest('.collapseButton').length === 0) {
      toggleRoleAssignment();
    }
  });

  // Socket events

  // Whenever the server emits 'login', log the login message
  socket.on('login', (data) => {
    connected = true;
    saveSeat({ username: username, token: data.token });
    // Hide any error messages
    $('.usernameError').fadeOut();
    // Now that login is confirmed, show the chat page
    $loginPage.fadeOut();
    $chatPage.css('display', 'grid');
    $loginPage.off('click');
    
    // Display the welcome message
    var message = (data.resumed ? "Welcome back, " : "Welcome, ") + username;
    log(message, {
      prepend: false
    });
    addParticipantsMessage(data);
    if (isInGame && !data.resumed) {
      log('The game you were in has ended.');
    }
    // Initialize quest tokens
    initializeQuestTokens();
    // Request current user list from server
    socket.emit('get users');
  });

  // Whenever the server emits 'username taken', show error and stay on login page
  socket.on('username taken', (data) => {
    // Show error message on login page
    var $errorMessage = $('.usernameError');
    if ($errorMessage.length === 0) {
      $errorMessage = $('<div class="usernameError"></div>');
      $('.form').append($errorMessage);
    }
    $errorMessage.text(data.message || 'Username is already taken. Please choose another.').fadeIn();
    
    // Clear the username input and refocus
    $chatPage.hide(); // Shown if the username was taken while this player was disconnected
    $loginPage.stop(true, true).show();
    $usernameInput.val('').focus();
    username = null; // Reset username so user can try again
    forgetSeat();
  });

  // Whenever the server emits 'new message', update the chat body
  socket.on('new message', (data) => {
    addChatMessage(data);
  });

  // Whenever the server emits 'user joined', log it in the chat body
  socket.on('user joined', (data) => {
    log(data.username + ' joined');
    addParticipantsMessage(data);
    // Request updated user list
    socket.emit('get users');
  });

  // Whenever the server emits 'user left', log it in the chat body
  socket.on('user left', (data) => {
    log(data.username + ' left');
    addParticipantsMessage(data);
    removeChatTyping(data);
    // Request updated user list
    socket.emit('get users');
  });

  // A player of a running game keeps their seat while they are away
  socket.on('user disconnected', (data) => {
    log(data.username + ' disconnected. Their seat is held until they return.');
  });

  socket.on('user reconnected', (data) => {
    log(data.username + ' reconnected');
  });

  // Whenever the server emits 'typing', show the typing message
  socket.on('typing', (data) => {
    addChatTyping(data);
  });

  // Whenever the server emits 'stop typing', kill the typing message
  socket.on('stop typing', (data) => {
    removeChatTyping(data);
  });

  // Runs on page load and whenever a dropped connection recovers
  socket.on('connect', () => {
    username = username || loadSeat().username;
    if (username) {
      // Drop answers given while disconnected. The server asks again for any that it still needs.
      socket.sendBuffer = [];
      joinGame();
    }
  });

  // The server asks whether this tab is still using its seat before giving it to another one
  socket.on('seat check', (reply) => {
    reply();
  });

  socket.on('disconnect', (reason) => {
    log('You have been disconnected', { tone: 'error' });
    if (reason === 'io server disconnect') {
      log('Your seat was opened somewhere else. Refresh the page to return to it.', { tone: 'error' });
    }
  });

  socket.on('reconnect', () => {
    log('You have been reconnected');
  });

  socket.on('reconnect_error', () => {
    log('The attempt to reconnect has failed', { tone: 'error' });
  });

  // Track if we've cleared quest results for this role assignment round
  var questResultsClearedForNewGame = false;
  
  // Reset everything about a game except the quest board
  const resetGameState = () => {
    isVoting = false;
    pendingVote = null;
    isQuestVoting = false;
    pendingQuestVote = null;
    endFlip();
    isSelectingTeam = false;
    selectedTeam = [];
    isAssassinPhase = false;
    pendingAssassinGuess = null;
    goodTeamPlayers = [];
    ladyHolder = null;
    isLadyPhase = false;
    pendingLadyTarget = null;
    ladyEligiblePlayers = [];
    hideActionButtons();
    
    questResultsClearedForNewGame = false;
    voteTrackAtRequest = 1; // Reset vote track at request
    
    $('.teamPreview').remove();
  };
  
  // Show the player their role, in place of any earlier role messages
  const showRole = (data) => {
    $('.messages .role-assignment-message').remove();
    
    var $message = $('<li class="log role-assignment-message"></li>').text('Role: ').append($('<strong>').text(data.role));
    addMessageElement($message, {
      prepend: false
    });
    
    // Add reveal information if available
    if (data.reveal !== undefined) {
      var $revealMessage = $('<li class="log role-assignment-message"></li>').text('Reveal: ' + applyRenamesToString(data.reveal));
      addMessageElement($revealMessage, {
        prepend: false
      });
    }
  };

  // Whenever the server emits 'role assigned', show the role to the player
  socket.on('role assigned', (data) => {
    isInGame = true;
    // The last proposal belongs to the previous game
    clearProposalHighlight();
    // Prompts from an unfinished game no longer apply
    isVoting = false;
    isQuestVoting = false;
    isSelectingTeam = false;
    selectedTeam = [];
    $('.teamPreview').remove();
    isAssassinPhase = false;
    pendingAssassinGuess = null;
    endFlip();
    hideActionButtons();
    
    // Clear quest results when roles are assigned (new game starting)
    // Only clear once per role assignment round
    if (!questResultsClearedForNewGame) {
      questResults = {};
      voteHistory = {};
      questMissionHistory = {};
      questResultsClearedForNewGame = true;
      voteTrackAtRequest = 1; // Reset vote track at request for new game
      // Re-initialize quest tokens to clear visual styling
      initializeQuestTokens();
    }
    
    // Separate this game from the previous one. Re-assigning roles before any
    // vote, or right after a mission's separator, does not add another line.
    if (hasUnseparatedVotes) {
      addSeparator();
    }
    
    // Start the display of a new game, and make room for the table
    gameInProgress = true;
    $chatPage.addClass('inGame');
    tableNotice = null;
    proposedTeam = [];
    setRoleAssignmentCollapsed(true);
    updateActionButtons();
    updatePlayerCircle();
    
    showRole(data);
  });

  // Whenever this player joins or returns, the server sends the whole game as it stands.
  // Requests for anything they still have to answer follow separately.
  socket.on('game state', (data) => {
    resetGameState();
    isInGame = data.role !== undefined;
    questResults = data.questResults;
    voteHistory = data.voteHistory;
    questMissionHistory = data.missionHistory;
    voteTrackAtRequest = data.voteTrack;
    lancelotCards = {}; // The cards follow separately
    
    // Show the table during a game, and the setup otherwise
    gameInProgress = isInGame || Boolean(data.isWatching);
    $chatPage.toggleClass('inGame', gameInProgress);
    proposedTeam = data.proposal ? data.proposal.team : [];
    tableNotice = data.assassin ? getAssassinNotice(data.assassin) : null;
    setRoleAssignmentCollapsed(gameInProgress);
    initializeQuestTokens();
    
    if (data.isWatching) {
      log('A game is in progress. You can play when roles are next assigned.');
    }
    if (isInGame) {
      showRole(data);
      
      // What this player has learned or done since roles were assigned
      var notes = data.ladyResults.map(function(result) {
        return 'The Lady of the Lake told you: ' + result.target + ' is ' + result.loyalty.toUpperCase() + '.';
      });
      if (data.lancelotTeam) {
        notes.push('You are now on the ' + data.lancelotTeam + ' team.');
      }
      if (data.hasFlipped) {
        notes.push('You have flipped a vote. You can no longer fail quests.');
      }
      notes.forEach(function(note) {
        log(note, { className: 'role-assignment-message' });
      });
    }
    if (data.proposal) {
      clearProposalHighlight();
      log(data.proposal.leader + ' selected team: ', {
        boldText: data.proposal.team.join(', '),
        className: 'current-proposal'
      });
    }
  });

  // Handle role assignment error
  socket.on('role assignment error', (data) => {
    clearTimeout(firstTeamTimer);
    if (data.message) {
      showRoleAssignmentError(data.message);
    }
  });

  // Whenever the server emits 'user list', update the connected users
  socket.on('user list', (data) => {
    var previousUsers = connectedUsers.slice(); // Copy previous user list
    connectedUsers = data.users || [];
    disconnectedUsers = data.disconnected || [];
    watchingUsers = data.watching || [];
    addParticipantsMessage({ numUsers: connectedUsers.length });
    
    // Clear open dropdown tracking for users who disconnected
    // This prevents stale state from affecting the UI
    var currentUserSet = {};
    connectedUsers.forEach(function(user) {
      currentUserSet[user] = true;
    });
    
    // Remove tracking for users who are no longer connected
    Object.keys(openDropdowns).forEach(function(key) {
      var username = key.split('_').slice(0, -2).join('_'); // Usernames may contain underscores
      if (!currentUserSet[username]) {
        delete openDropdowns[key];
      }
    });
    
    // Update vote track and quest index from server if provided
    if (data.voteTrack !== undefined) {
      currentVoteTrack = data.voteTrack;
    }
    if (data.questIndex !== undefined) {
      currentQuestIndex = data.questIndex;
    }
    
    // Reset quest results clearing flag when a new game starts (quest 1, vote 1)
    if (currentQuestIndex === 1 && currentVoteTrack === 1) {
      questResultsClearedForNewGame = false;
      voteTrackAtRequest = 1; // Reset vote track at request for new game
    }
    
    updateRoleAssignmentUI();
    updatePlayerCircle();
    initializeQuestTokens(); // Update quest sizes based on number of players
    
    // Update team preview if team selection is active
    if (isSelectingTeam && username === connectedUsers[0]) {
      updateTeamPreview();
    }
  });

  // Whenever the server emits 'role sets updated', sync the role sets
  socket.on('role sets updated', (data) => {
    if (data.roleSets && Array.isArray(data.roleSets)) {
      roleSets = data.roleSets;
      updateRoleAssignmentUI();
    }
  });

  // Handle team selection request from server
  socket.on('request team selection', (data) => {
    if (data.questIndex) {
      requestTeamSelection(data.questIndex, data.requiredTeamSize);
    }
  });

  // Handle team selected confirmation
  socket.on('team selected', (data) => {
    if (data.leader && data.team) {
      // Only the most recent proposal is highlighted
      clearProposalHighlight();
      log(data.leader + ' selected team: ', {
        prepend: false,
        boldText: data.team.join(', '),
        className: 'proposal current-proposal'
      });
      proposedTeam = data.team;
      updatePlayerCircle();
      
      // Reset team selection state if we were selecting
      if (isSelectingTeam && username === connectedUsers[0]) {
        isSelectingTeam = false;
        selectedTeam = [];
        $('.teamPreview').remove();
        updatePlayerCircle();
        // Don't hide buttons here - let request vote handle showing voting buttons
        // This prevents race condition where buttons are hidden then immediately shown
      }
    }
  });

  // Handle team size error
  socket.on('team size error', (data) => {
    if (data.message) {
      log(data.message, {
        prepend: false
      });
    }
  });

  // Handle vote request
  socket.on('request vote', (data) => {
    if (data.team && data.leader) {
      isVoting = watchingUsers.indexOf(username) === -1;
      pendingVote = null; // Reset any pending vote
      // Update vote track and quest index from server
      if (data.voteTrack !== undefined) {
        currentVoteTrack = data.voteTrack;
        voteTrackAtRequest = data.voteTrack; // Store the vote track when vote is requested
      }
      if (data.questIndex !== undefined) {
        currentQuestIndex = data.questIndex;
      }
      hasUnseparatedVotes = true;
      proposedTeam = data.team;
      // The heading goes above the proposal it belongs to. The team is not repeated here:
      // the proposal shows it, and so does the question above the vote buttons
      log('Mission ' + currentQuestIndex + ' Vote ' + currentVoteTrack, {
        prepend: false,
        className: 'logHeading'
      }).insertBefore($('.messages .current-proposal'));
      scrollToLatest();
      // Update UI to reflect new vote track
      initializeVoteTrack();
      updatePlayerCircle();
      // Show action buttons
      updateActionButtons();
    }
  });

  // Handle quest vote request
  socket.on('request quest vote', (data) => {
    if (data.questIndex && data.team) {
        // Check if current user is on the team
        if (data.team.indexOf(username) !== -1) {
          isQuestVoting = true;
          pendingQuestVote = null; // Reset any pending quest vote
          canFailQuest = data.canFail !== false;
          log('You were selected for quest ' + data.questIndex + '. ' +
            (canFailQuest ? 'Succeed or Fail?' : 'You have flipped a vote, so you can only Succeed.'), {
            prepend: false
          });
          // Show action buttons
          updateActionButtons();
        }
    }
  });

  // Handle the public Lancelot cards
  socket.on('lancelot cards', (data) => {
    lancelotCards = data.cards || {};
    if (data.quest) {
      var isSwitch = lancelotCards[data.quest] === 'switch';
      log('Lancelot card for quest ' + data.quest + ': ' +
        (isSwitch ? 'Switch. The two Lancelots have secretly swapped teams.' : 'No Change.'));
    }
    initializeQuestTokens();
  });

  // Sent only to a Lancelot whose team has changed
  socket.on('lancelot team', (data) => {
    log('You are now on the ' + data.team + ' team.', {
      tone: 'private'
    });
  });

  // Handle the offer to flip a quest vote, sent only to an Agitator
  socket.on('request flip', (data) => {
    flipTargets = data.targets || [];
    pendingFlipTarget = null;
    log('You are the Agitator. Until everyone has voted, you can click on a team member at the table to secretly flip their vote. You can do this once per game, and you cannot fail quests afterwards.', {
      tone: 'private'
    });
    updatePlayerCircle();
    updateActionButtons();
  });

  socket.on('flip accepted', (data) => {
    log('You flipped the vote of ' + data.target + '. You can no longer fail quests.', {
      tone: 'private'
    });
  });

  // Handle vote result
  socket.on('vote result', (data) => {
    if (data.approved !== undefined) {
      // Reset voting state
      isVoting = false;
      pendingVote = null;
      hideActionButtons();
      
      // Update vote track from server
      if (data.voteTrack !== undefined) {
        currentVoteTrack = data.voteTrack;
        initializeVoteTrack();
        updatePlayerCircle();
      }
      
      // Store vote history for current quest
      // Use voteTrackAtRequest (the vote track when vote was requested) instead of the current voteTrack
      // because the server increments voteTrack after a rejected vote
      if (!voteHistory[currentQuestIndex]) {
        voteHistory[currentQuestIndex] = [];
      }
      voteHistory[currentQuestIndex].push({
        voteTrack: voteTrackAtRequest,
        team: data.team || [],
        leader: data.leader || '',
        approveVoters: data.approveVoters || [],
        rejectVoters: data.rejectVoters || [],
        approved: data.approved,
        approveCount: data.approveCount || 0,
        rejectCount: data.rejectCount || 0
      });
      
      // Refresh vote track to update tooltips with new vote data
      initializeVoteTrack();
      
      // Display individual votes
      var approveText = 'Approve: ' + (data.approveVoters && data.approveVoters.length > 0 ? data.approveVoters.join(', ') : 'None');
      var rejectText = 'Reject: ' + (data.rejectVoters && data.rejectVoters.length > 0 ? data.rejectVoters.join(', ') : 'None');
      
      log(approveText, {
        prepend: false,
        tone: 'approve'
      });
      log(rejectText, {
        prepend: false,
        tone: 'reject'
      });
      
      var resultText = 'Vote result: ';
      if (data.approved) {
        resultText += 'APPROVED (' + data.approveCount + ' approve, ' + data.rejectCount + ' reject). Mission ' + currentQuestIndex + ' begins!';
        log(resultText, {
          prepend: false,
          className: 'logResult',
          tone: 'approve'
        });
        
        // Quest voting will be initiated by server, don't proceed here
        // The quest result handler will handle proceeding to next quest
      } else {
        resultText += 'REJECTED (' + data.approveCount + ' approve, ' + data.rejectCount + ' reject).';
        log(resultText, {
          prepend: false,
          className: 'logResult',
          tone: 'reject'
        });
        
        proposedTeam = [];
        updatePlayerCircle();
        
        // Rotate leader
        rotateLeader();
        
        // If vote track hasn't reached 5, request new team selection
        if (currentVoteTrack > 5) {
          log('Vote track reached 5. Game over - spies win!', {
            prepend: false
          });
        } else {
          setTimeout(function() {
            socket.emit('start team selection', {
              questIndex: currentQuestIndex
            });
          }, 1000);
        }
      }
      
      // Update quest tokens to refresh tooltips
      initializeQuestTokens();
    }
  });

  // Handle quest result
  socket.on('quest result', (data) => {
    if (data.questIndex && data.successCount !== undefined && data.failCount !== undefined) {
      // Reset quest voting state
      isQuestVoting = false;
      pendingQuestVote = null;
      endFlip();
      hideActionButtons();
      
      // Update vote track from server (should be reset to 1)
      if (data.voteTrack !== undefined) {
        currentVoteTrack = data.voteTrack;
        initializeVoteTrack();
      }
      
      // Use server-provided quest success status if available, otherwise calculate
      var questSucceeded = data.questSucceeded !== undefined ? data.questSucceeded : (data.failCount === 0);
      
      // Store quest result
      questResults[data.questIndex] = questSucceeded ? 'success' : 'fail';
      proposedTeam = [];
      
      // Store quest mission history
      questMissionHistory[data.questIndex] = {
        team: data.team || [],
        successCount: data.successCount,
        failCount: data.failCount,
        questSucceeded: questSucceeded
      };
      
      // Publish quest results to everyone
      log('Quest ' + data.questIndex + ' results: ' + data.successCount + ' Success, ' + data.failCount + ' Fail', {
        prepend: false,
        className: 'logResult',
        tone: questSucceeded ? 'good' : 'evil'
      });
      
      // Show successful quest count if provided
      if (data.successfulQuests !== undefined) {
        log('Good team has won ' + data.successfulQuests + ' quest(s)', {
          prepend: false,
          tone: 'good'
        });
      }
      
      // Sync quest index with server, then increment
      currentQuestIndex = data.questIndex;
      // Increment quest token (this will also increment currentQuestIndex)
      incrementQuestToken();
      
      // Re-initialize quest tokens to show success/fail styling
      initializeQuestTokens();
      
      // Update player circle to reflect new vote track
      updatePlayerCircle();
      
      // After 3 good wins the server triggers the assassin phase, and after 3 fails evil wins
      // Don't proceed to next quest in either case
      if (data.successfulQuests >= 3 || data.failedQuests >= 3) {
        return;
      }
      
      // incrementQuestToken has already moved currentQuestIndex to the next mission
      if (currentQuestIndex <= 5) {
        addSeparator();
      }
      
      // Rotate leader (server handles this, wait for user list update)
      // After user list updates, request team selection for next quest
      setTimeout(function() {
        if (currentQuestIndex <= 5) {
          socket.emit('start team selection', {
            questIndex: currentQuestIndex
          });
        }
      }, 1500); // Wait for user list to update
    }
  });

  // Handle assassin phase started
  socket.on('assassin phase started', (data) => {
    if (data.assassin) {
      log('Good team has won 3 quests! Assassin phase begins. ' + data.assassin + ' is the Assassin.', {
        prepend: false,
        tone: 'evil'
      });
      tableNotice = getAssassinNotice(data.assassin);
      updatePlayerCircle();
    }
  });

  // Handle request for assassin guess
  socket.on('request assassin guess', (data) => {
    isAssassinPhase = true;
    pendingAssassinGuess = null;
    goodTeamPlayers = data.goodTeamPlayers || [];
    
    // Show minions of Mordred information again
    if (data.minionsOfMordred && data.minionsOfMordred.length > 0) {
      log('Minions of Mordred - ' + data.minionsOfMordred.join(', '), {
        prepend: false,
        tone: 'private'
      });
    }
    
    // Tell the player they are the assassin and who they need to kill
    var targetMessage = 'You are the Assassin! You need to kill ' + (data.targetDescription || 'the target') + '.';
    log(targetMessage, {
      prepend: false,
      tone: 'private'
    });
    
    log('Choose a good team player at the table to make your guess.', {
      prepend: false,
      tone: 'private'
    });
    
    if (goodTeamPlayers.length > 0) {
      log('Good team players: ' + goodTeamPlayers.join(', '), {
        prepend: false
      });
    }
    
    // Update player circle to make names clickable
    updatePlayerCircle();
    // Show message to select a player
    updateActionButtons();
  });
  
  // Handle partial assassin guess (for Tristan/Isolde when one is guessed correctly)
  socket.on('assassin guess partial', (data) => {
    if (data.message) {
      log(data.message, {
        prepend: false,
        tone: 'private'
      });
    }
    
    // Reset pending guess to allow another guess
    pendingAssassinGuess = null;
    
    // Update player circle to allow another selection
    updatePlayerCircle();
    updateActionButtons(); // Show message again
  });
  
  // Handle assassin guess error
  socket.on('assassin guess error', (data) => {
    if (data.message) {
      log(data.message, {
        prepend: false,
        tone: 'error'
      });
    }
    // Reset guess to allow trying again
    pendingAssassinGuess = null;
    updatePlayerCircle();
    updateActionButtons(); // Show message again
  });

  // Handle the public Lady of the Lake state (option, holder, whether a choice is pending)
  socket.on('lady state', (data) => {
    $ladyCheckbox.prop('checked', data.option);
    ladyHolder = data.holder;
    ladyChoosing = data.choosing;
    updateRoleAssignmentSummary();
    
    // Leave the choosing state when the choice is over or no longer ours
    if (isLadyPhase && (!data.choosing || ladyHolder !== username)) {
      isLadyPhase = false;
      pendingLadyTarget = null;
      updateActionButtons();
    }
    updatePlayerCircle();
  });

  // Handle request for the holder to choose a player
  socket.on('request lady choice', (data) => {
    isLadyPhase = true;
    ladyEligiblePlayers = data.eligiblePlayers || [];
    // Keep a selection made before a repeated request, if it is still allowed
    if (ladyEligiblePlayers.indexOf(pendingLadyTarget) === -1) {
      pendingLadyTarget = null;
    }
    
    log('You hold the Lady of the Lake. Choose a player at the table to learn whether they are good or evil.', {
      prepend: false,
      tone: 'private'
    });
    updatePlayerCircle();
    updateActionButtons();
  });

  // Handle the private result, sent only to the player who used the Lady of the Lake
  socket.on('lady result', (data) => {
    log('The Lady of the Lake tells you: ' + data.target + ' is ' + data.loyalty.toUpperCase() + '.', {
      prepend: false,
      className: 'isLoyalty-' + data.loyalty,
      tone: 'private'
    });
  });

  socket.on('lady choice error', (data) => {
    log(data.message, {
      prepend: false,
      tone: 'error'
    });
  });

  socket.on('lady announcement', (data) => {
    log(data.message, {
      prepend: false,
      tone: 'lady'
    });
  });

  // Handle waiting status updates
  socket.on('waiting status', (data) => {
    updateWaitingStatus(data);
  });

  // Handle game over
  socket.on('game over', (data) => {
    isInGame = false;
    resetGameState();
    
    // The final board stays until roles are assigned again, which clears it
    gameInProgress = false;
    $chatPage.removeClass('inGame');
    proposedTeam = [];
    tableNotice = { title: data.winner === 'good' ? 'Good wins' : 'Evil wins', detail: 'Game over' };
    initializeQuestTokens();
    updatePlayerCircle();
    showActionButtons([
      {
        text: 'Set Up Next Game',
        class: 'isPrimary',
        handler: function() {
          hideActionButtons();
          setRoleAssignmentCollapsed(false);
          $('.board').scrollTop(0);
          $collapseButton.focus();
        }
      }
    ]);
    
    // Clear waiting status
    $('.waiting-status-message').remove();
    
    var winnerTone = data.winner === 'good' ? 'good' : 'evil';
    var winnerText = data.winner === 'good' ? 'GOOD TEAM WINS!' : 'EVIL TEAM WINS!';
    
    log('Game over', {
      prepend: false,
      className: 'gameOverLabel isWinner-' + winnerTone
    });
    log(winnerText, {
      prepend: false,
      className: 'gameOverTitle isWinner-' + winnerTone
    });
    
    if (data.reason) {
      log(data.reason, {
        prepend: false,
        className: 'gameOverReason isWinner-' + winnerTone
      });
    }
    
    if (data.guessedPlayer && data.actualMerlin) {
      log('Assassin guessed: ' + data.guessedPlayer, {
        prepend: false
      });
      log('Actual Merlin: ' + data.actualMerlin, {
        prepend: false
      });
    }
  });

});

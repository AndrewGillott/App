const API_BASE = '/api/rooms';

const state = {
  name: '',
  room: '',
  mode: 'cook',
  userId: crypto.randomUUID(),
  index: 0,
  peers: new Map(),
  votes: new Map(),
  matches: [],
  isCreator: false,
  eventSource: null,
};

const setupEl = document.getElementById('setup');
const matcherEl = document.getElementById('matcher');
const createRoomBtn = document.getElementById('createRoomBtn');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const startBtn = document.getElementById('startBtn');
const yesBtn = document.getElementById('yesBtn');
const noBtn = document.getElementById('noBtn');
const cardEl = document.getElementById('card');
const mealImageEl = document.getElementById('mealImage');
const mealNameEl = document.getElementById('mealName');
const mealMetaEl = document.getElementById('mealMeta');
const roomLabelEl = document.getElementById('roomLabel');
const modeLabelEl = document.getElementById('modeLabel');
const presenceLabelEl = document.getElementById('presenceLabel');
const matchListEl = document.getElementById('matchList');
const recipePanelEl = document.getElementById('recipePanel');
const recipeTitleEl = document.getElementById('recipeTitle');
const recipeDescriptionEl = document.getElementById('recipeDescription');
const ingredientListEl = document.getElementById('ingredientList');
const recipeStepsEl = document.getElementById('recipeSteps');
const toastEl = document.getElementById('toast');

const mealsByType = {
  cook: generateMeals('cook'),
  takeaway: generateMeals('takeaway'),
};

const mealIndexById = new Map();
for (const meal of [...mealsByType.cook, ...mealsByType.takeaway]) {
  mealIndexById.set(meal.id, meal);
}

let dragStartX = null;

createRoomBtn.addEventListener('click', () => {
  document.getElementById('roomInput').value = createRoomCode();
  state.isCreator = true;
  showToast('Room code created. Share it with your friend.');
});

joinRoomBtn.addEventListener('click', () => {
  state.isCreator = false;
  showToast('Joining existing room. Enter code and nickname.');
});

startBtn.addEventListener('click', startMatching);
yesBtn.addEventListener('click', () => submitVote(true));
noBtn.addEventListener('click', () => submitVote(false));

cardEl.addEventListener('pointerdown', (event) => {
  dragStartX = event.clientX;
});

cardEl.addEventListener('pointermove', (event) => {
  if (dragStartX === null) return;
  const delta = event.clientX - dragStartX;
  cardEl.classList.toggle('swiping-right', delta > 30);
  cardEl.classList.toggle('swiping-left', delta < -30);
});

cardEl.addEventListener('pointerup', (event) => {
  if (dragStartX === null) return;
  const delta = event.clientX - dragStartX;
  if (delta > 80) submitVote(true);
  if (delta < -80) submitVote(false);
  dragStartX = null;
  cardEl.classList.remove('swiping-right', 'swiping-left');
});

setInterval(() => {
  if (!state.room) return;
  post(`/presence`, { userId: state.userId }).catch(() => {});
  prunePeers();
  updatePresence();
}, 3000);

async function startMatching() {
  const name = document.getElementById('nameInput').value.trim();
  const room = document.getElementById('roomInput').value.trim().toUpperCase();
  const selectedMode = document.querySelector('input[name="mealType"]:checked')?.value;

  if (!name || !room || !selectedMode) {
    showToast('Enter nickname, room code, and meal mode first.');
    return;
  }

  state.name = name;
  state.room = room;
  state.mode = selectedMode;

  try {
    const result = await post('/join', {
      userId: state.userId,
      nickname: state.name,
      mode: state.mode,
      isCreator: state.isCreator,
    });

    state.mode = result.mode || state.mode;
    setupEl.classList.add('hidden');
    matcherEl.classList.remove('hidden');
    roomLabelEl.textContent = room;
    modeLabelEl.textContent = state.mode === 'cook' ? 'Meal In' : 'Takeaway';

    requestNotificationPermission();
    openEvents();
    renderCurrentMeal();
  } catch (error) {
    showToast(`Could not join room: ${error.message}`);
  }
}

function openEvents() {
  if (state.eventSource) state.eventSource.close();
  state.eventSource = new EventSource(`${API_BASE}/${encodeURIComponent(state.room)}/events`);

  state.eventSource.onmessage = (event) => {
    const data = JSON.parse(event.data);
    handleEvent(data);
  };

  state.eventSource.onerror = () => {
    showToast('Connection lost. Attempting to reconnect...');
  };
}

function handleEvent(data) {
  if (!data?.type) return;

  if (data.type === 'snapshot') {
    if (data.mode && data.mode !== state.mode) {
      state.mode = data.mode;
      modeLabelEl.textContent = state.mode === 'cook' ? 'Meal In' : 'Takeaway';
      state.index = 0;
      renderCurrentMeal();
    }

    state.peers.clear();
    for (const user of data.users || []) {
      if (user.id !== state.userId) {
        state.peers.set(user.id, { nickname: user.nickname, lastSeen: user.lastSeen || Date.now() });
      }
    }
    updatePresence();
    return;
  }

  if (data.type === 'presence') {
    const users = data.users || [];
    state.peers.clear();
    for (const user of users) {
      if (user.id !== state.userId) {
        state.peers.set(user.id, { nickname: user.nickname, lastSeen: user.lastSeen || Date.now() });
      }
    }

    if (data.mode && data.mode !== state.mode) {
      state.mode = data.mode;
      modeLabelEl.textContent = state.mode === 'cook' ? 'Meal In' : 'Takeaway';
      state.index = 0;
      renderCurrentMeal();
      showToast(`Room mode set to ${state.mode === 'cook' ? 'Meal In' : 'Takeaway'}.`);
    }

    updatePresence();
    return;
  }

  if (data.type === 'vote') {
    const currentVotes = state.votes.get(data.mealId) || {};
    currentVotes[data.userId] = data.like;
    state.votes.set(data.mealId, currentVotes);
    return;
  }

  if (data.type === 'match') {
    const matchedMeal = mealIndexById.get(data.meal?.id);
    if (matchedMeal) registerMatch(matchedMeal);
  }
}

async function submitVote(like) {
  const meals = mealsByType[state.mode];
  const meal = meals[state.index % meals.length];
  const currentVotes = state.votes.get(meal.id) || {};
  currentVotes[state.userId] = like;
  state.votes.set(meal.id, currentVotes);

  if (like) {
    showToast(`You liked ${meal.name}. Great choice!`);
    maybeNotify('Great choice!', `You swiped YES on ${meal.name}.`);
  }

  try {
    await post('/vote', { userId: state.userId, meal, like });
  } catch (error) {
    showToast(`Vote failed: ${error.message}`);
  }

  state.index += 1;
  renderCurrentMeal();
}

function registerMatch(meal) {
  if (state.matches.includes(meal.id)) return;
  state.matches.push(meal.id);

  const li = document.createElement('li');
  li.textContent = `${meal.name} (${meal.cuisine})`;
  matchListEl.prepend(li);

  if (meal.type === 'cook' && meal.recipe) {
    renderRecipe(meal);
  }

  const message = `🎉 Match found: ${meal.name}!`;
  showToast(message);
  maybeNotify('Meal match found!', message);
}

function renderRecipe(meal) {
  recipePanelEl.classList.remove('hidden');
  recipeTitleEl.textContent = `${meal.name} Recipe`;
  recipeDescriptionEl.textContent = `${meal.cuisine} • ${meal.style} • ${meal.spice} spice`;

  ingredientListEl.innerHTML = '';
  for (const item of meal.recipe.ingredients) {
    const li = document.createElement('li');
    li.textContent = item;
    ingredientListEl.append(li);
  }

  recipeStepsEl.innerHTML = '';
  for (const step of meal.recipe.steps) {
    const li = document.createElement('li');
    li.textContent = step;
    recipeStepsEl.append(li);
  }
}

function renderCurrentMeal() {
  const meals = mealsByType[state.mode];
  const meal = meals[state.index % meals.length];
  mealNameEl.textContent = meal.name;
  mealMetaEl.textContent = `${meal.cuisine} • ${meal.style} • ${meal.spice} spice • ${meal.price}`;
  mealImageEl.src = meal.image;
  mealImageEl.alt = `Preview of ${meal.name}`;
}

function updatePresence() {
  const connected = Math.min(2, state.peers.size + 1);
  presenceLabelEl.textContent = `${connected} / 2`;
}

function prunePeers() {
  const now = Date.now();
  for (const [id, peer] of state.peers.entries()) {
    if (now - peer.lastSeen > 20000) state.peers.delete(id);
  }
}

function requestNotificationPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') Notification.requestPermission();
}

function maybeNotify(title, body) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    new Notification(title, { body });
  }
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toastEl.classList.add('hidden'), 2800);
}

async function post(pathname, payload) {
  const response = await fetch(`${API_BASE}/${encodeURIComponent(state.room)}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function createRoomCode() {
  const token = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `MEAL-${token}`;
}

function generateMeals(type) {
  const cuisines = ['Italian', 'Mexican', 'Japanese', 'Thai', 'Indian', 'Mediterranean', 'Korean', 'French', 'Greek', 'American'];
  const bases = type === 'cook'
    ? ['Rice Bowl', 'Noodle Bowl', 'Wrap', 'Flatbread', 'Salad', 'Tacos', 'Pasta', 'Stew', 'Skillet', 'Soup']
    : ['Sushi Box', 'Burrito', 'Pizza', 'Curry Tray', 'Burger', 'Kebab', 'Noodle Box', 'Pita', 'Bento', 'Taco Combo'];
  const proteins = ['Chicken', 'Beef', 'Tofu', 'Shrimp', 'Mushroom', 'Lamb', 'Pork', 'Falafel', 'Salmon', 'Eggplant'];
  const styles = ['Street', 'Comfort', 'Fusion', 'Classic', 'Smoky', 'Crispy', 'Creamy', 'Herb', 'Charred', 'Slow-cooked'];
  const spiceLevels = ['Mild', 'Medium', 'Hot', 'Extra-hot'];
  const prices = ['$', '$$', '$$$'];

  const meals = [];
  let id = 1;

  for (const cuisine of cuisines) {
    for (const base of bases) {
      for (const protein of proteins) {
        for (const style of styles) {
          const spice = spiceLevels[(id + style.length) % spiceLevels.length];
          const name = `${style} ${protein} ${base}`;
          meals.push({
            id: `${type}-${id}`,
            type,
            name,
            cuisine,
            style,
            spice,
            price: prices[id % prices.length],
            image: makeMealImage(name, cuisine, type),
            recipe: type === 'cook' ? createRecipe(name, cuisine, protein, base, spice) : null,
          });
          id += 1;
        }
      }
    }
  }

  return meals;
}

function createRecipe(name, cuisine, protein, base, spice) {
  return {
    ingredients: [
      `300g ${protein.toLowerCase()}`,
      `2 tbsp ${cuisine.toLowerCase()} seasoning blend`,
      `1 ${base.toLowerCase()}`,
      '2 cloves garlic, minced',
      '1 onion, sliced',
      '2 tbsp olive oil',
      '1 cup chopped vegetables',
      'Salt and black pepper to taste',
    ],
    steps: [
      `Prep all ingredients for ${name} and season the ${protein.toLowerCase()} with spices.`,
      'Heat oil in a pan and sauté onion and garlic until fragrant.',
      `Cook the ${protein.toLowerCase()} until browned and cooked through.`,
      'Add vegetables and stir-fry for 3-4 minutes.',
      `Assemble with the ${base.toLowerCase()}, finish with herbs, and adjust to ${spice.toLowerCase()} heat.`,
    ],
  };
}

function makeMealImage(name, cuisine, type) {
  const subtitle = type === 'cook' ? 'Meal In' : 'Takeaway';
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='720' height='420'>
    <defs>
      <linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>
        <stop offset='0%' stop-color='#ff9966'/>
        <stop offset='100%' stop-color='#ff5e62'/>
      </linearGradient>
    </defs>
    <rect width='100%' height='100%' fill='url(#g)'/>
    <text x='50%' y='46%' dominant-baseline='middle' text-anchor='middle' fill='white' font-size='42' font-family='Arial' font-weight='700'>${escapeXml(name)}</text>
    <text x='50%' y='60%' dominant-baseline='middle' text-anchor='middle' fill='white' font-size='28' font-family='Arial'>${escapeXml(cuisine)} • ${escapeXml(subtitle)}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

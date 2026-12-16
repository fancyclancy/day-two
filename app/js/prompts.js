// Prompts: questions to write from, in packs. All written for Day Two, except the Wisdom pack, whose quotes come
// from public-domain translations and were each checked against the original text (pipeline/wisdom/).
// Each prompt keeps a stable id ('g-012', 'w-m01'): entries store it, so never renumber or reuse one.
// A pack writes into a journal: Gratitude, Dreams and Travel into the journals of those names (the seeded ones),
// the rest into the journal last written in. The journal can be changed per pack on its page.
import { WISDOM } from './wisdom.js';

export const PACKS = [
  { id: 'gratitude', name: 'Gratitude', journal: 'Gratitude', on: true, five: true,
    blurb: 'A question, then five good things from your day.' },
  { id: 'wisdom', name: 'Wisdom', on: true,
    blurb: 'A line from the contemplative traditions, then what you think about it.' },
  { id: 'reflection', name: 'Reflection', on: true, blurb: 'Questions for looking at how things are going.' },
  { id: 'review', name: 'Day in review', on: true, blurb: 'What happened, who was there, how it felt.' },
  { id: 'memories', name: 'Memories', on: true, blurb: 'Your past, while you still remember it well.' },
  { id: 'dreams', name: 'Dreams', journal: 'Dreams', on: false, blurb: 'For the mornings you wake up remembering.' },
  { id: 'travel', name: 'Travel', journal: 'Travel', on: false, blurb: 'For days away from home.' },
];

const LISTS = {
  gratitude: [
    'What made you smile today?',
    'Who made today a little easier?',
    'What’s something small you’d miss if it were gone?',
    'What did your body let you do today?',
    'What did you eat or drink lately that you really enjoyed?',
    'Which person are you glad is in your life right now, and why?',
    'What went better than you expected?',
    'What’s a comfort you usually take for granted?',
    'What did you learn today?',
    'What sound, smell or sight stopped you for a second?',
    'Who taught you something you still use?',
    'What’s something in your home you love using?',
    'What was the best part of this morning?',
    'What made you laugh recently?',
    'What kindness did someone show you this week?',
    'What problem turned out not to be a problem?',
    'What was good about today’s weather?',
    'Which song, book or film are you grateful for lately?',
    'What freedom do you have now that you didn’t always have?',
    'What are you looking forward to?',
    'What did you do today that you’re quietly proud of?',
    'Which friend would you thank today if you could?',
    'What place makes you feel at home?',
    'What ordinary moment felt good today?',
    'What opportunity do you have right now?',
    'What did someone say that stayed with you?',
    'What skill are you glad you have?',
    'What helped you rest?',
    'Who do you love being around, and what do they bring?',
    'What did you notice outside today?',
    'What hard time taught you something you’re now grateful for?',
    'What do you own that has a story?',
    'What made today different from yesterday?',
    'What simple pleasure did you enjoy this week?',
    'Who in your family are you thankful for today?',
    'What did you get done that you’d been putting off?',
    'What made you feel safe today?',
    'What’s something beautiful you saw?',
    'What tradition are you glad to have?',
    'Which part of your routine do you enjoy most?',
    'What do you appreciate about where you live?',
    'What did a stranger do that you noticed?',
    'What idea excited you recently?',
    'What are you grateful to have let go of?',
    'What would your past self be happy to see now?',
    'What did you taste today that was good?',
    'Who helped you without being asked?',
    'What made you feel capable today?',
    'What memory still makes you feel warm?',
    'What’s going right, even if other things aren’t?',
    'What gave you energy today?',
    'What do you appreciate about yourself today?',
    'What small luxury did you allow yourself?',
    'What conversation are you glad you had?',
    'What are you grateful for that you’ve never written down?',
    'What made today worth getting up for?',
    'What can you do now that you couldn’t a year ago?',
    'Who would you call first with good news, and why them?',
    'Where did you find a moment of quiet today?',
    'What are you glad about tonight?',
  ],
  reflection: [
    'What’s on your mind that you haven’t said out loud?',
    'What are you putting off, and why?',
    'What would you do this week if you weren’t afraid?',
    'What’s something you’ve changed your mind about?',
    'When did you last feel completely yourself?',
    'What is taking more of your energy than it deserves?',
    'What do you need more of right now? And less of?',
    'What would you tell yourself a year ago?',
    'What does a good day look like for you?',
    'What are you holding on to that you could put down?',
    'Which habit is serving you well, and which isn’t?',
    'What question do you keep coming back to?',
    'What would you like to be remembered for?',
    'Where do you feel stuck, and what’s one small step out?',
    'What drains you, and what fills you up?',
    'What did you learn about yourself this week?',
    'What matters to you more than it did five years ago?',
    'What boundary would you like to keep better?',
    'Who do you admire, and what does that say about you?',
    'What would make the next month feel well spent?',
    'Which feeling visited you most today?',
    'What are you curious about lately?',
    'What did you do today only because it was expected of you?',
    'What does rest really mean for you?',
    'What would you like to forgive?',
    'What are you proud of that nobody else knows about?',
    'What did you used to love that you could come back to?',
    'If this year so far had a title, what would it be?',
    'What do you want more time for?',
    'What are you ready to begin?',
  ],
  review: [
    'What happened today, in three sentences?',
    'What was the high point of today, and the low point?',
    'Who did you spend time with today?',
    'What did you spend most of today on?',
    'What surprised you today?',
    'What would you do differently if you had today again?',
    'What did you eat today, and with whom?',
    'Where did you go today?',
    'What’s one thing you want to remember about today?',
    'How did you feel when you woke up, and how do you feel now?',
    'What did you finish today, and what’s still open?',
    'Which conversation from today stands out?',
    'What did you read, watch or listen to today?',
    'What did you notice today that you’d normally miss?',
    'What kept you busy today?',
    'What did you do for someone else today?',
    'What did you do just for yourself today?',
    'What made today hard?',
    'What made today easy?',
    'If you took one photo of today, what would it show?',
    'How did you move today?',
    'What are you carrying into tomorrow?',
    'What was the weather like today, outside and inside?',
    'What did you decide today?',
    'If today were a colour, which would it be?',
  ],
  memories: [
    'What’s your earliest memory?',
    'Describe the home you grew up in.',
    'Who was your best friend at ten, and what did you do together?',
    'What meal from your childhood can you still taste?',
    'What’s the best trip you’ve ever taken?',
    'Describe a teacher who changed something for you.',
    'Which song takes you straight back somewhere?',
    'What did a perfect summer day look like when you were young?',
    'What’s the bravest thing you’ve done?',
    'Describe the first place you lived on your own.',
    'Which family story gets told again and again?',
    'What did you want to be when you grew up?',
    'When did you know your life had changed?',
    'Who did you look up to as a child?',
    'Which smell brings back a memory?',
    'What gift will you never forget?',
    'Describe a day you’d love to live again.',
    'What did you learn from a grandparent?',
    'What were you doing this time last year?',
    'What mistake turned out well?',
    'Where did you use to go that no longer exists?',
    'What did you treasure as a child?',
    'Describe a night you stayed up far too late, and why.',
    'Which tradition from growing up do you still keep, or miss?',
    'What was hard about growing up that you understand better now?',
  ],
  dreams: [
    'What did you dream last night? Start with whatever you remember.',
    'Where were you in the dream?',
    'Who was in the dream, and what were they doing?',
    'How did the dream make you feel when you woke?',
    'What was the strangest detail?',
    'Was anything in the dream from your waking life?',
    'Did you know you were dreaming?',
    'What colours, sounds or textures do you remember?',
    'What did you want in the dream?',
    'If the dream had a title, what would it be?',
    'Have you had this dream before?',
    'How did the dream end, or where did it stop?',
    'What do you think the dream was about?',
    'If you could go back into the dream, what would you change?',
    'Who were you in the dream?',
    'Was something chasing you, or were you chasing something?',
    'What was the light like in the dream?',
    'Which object in the dream stands out?',
    'Describe the dream as if it were a scene in a film.',
    'What feeling from the dream is still with you?',
  ],
  travel: [
    'Where are you, and what does it look like right now?',
    'What did you notice first when you arrived?',
    'What did you eat today that you’d never had before?',
    'Who did you meet today?',
    'What’s different here from home?',
    'What’s the best view you’ve seen on this trip?',
    'What sounds fill this place?',
    'What went wrong, and how did you handle it?',
    'Which moment from today do you want to keep?',
    'How do people here spend their evenings?',
    'What did you get lost looking for?',
    'What would you bring home if you could?',
    'How are you different when you travel?',
    'What surprised you about this place?',
    'Which words of the local language have you picked up?',
    'What would you tell a friend coming here next?',
    'What’s the place you’re staying in like?',
    'What did you spend a long time looking at?',
    'What do you miss from home?',
    'Where would you go next from here?',
  ],
};
const PREFIX = { gratitude: 'g', reflection: 'r', review: 'd', memories: 'm', dreams: 'n', travel: 't' };

export const PROMPTS = [];
for (const p of PACKS) {
  if (p.id === 'wisdom') { for (const q of WISDOM) PROMPTS.push({ ...q, pack: 'wisdom' }); continue; }
  LISTS[p.id].forEach((text, i) => PROMPTS.push({ id: `${PREFIX[p.id]}-${String(i + 1).padStart(3, '0')}`, pack: p.id, text }));
}
const byId = new Map(PROMPTS.map(p => [p.id, p]));
export const prompt = (id) => byId.get(id) || null;
export const pack = (id) => PACKS.find(p => p.id === id) || null;
export const inPack = (id) => PROMPTS.filter(p => p.pack === id);

// What an entry keeps of its prompt: enough to show it even if the library changes later.
export function snapshot(p) {
  const s = { id: p.id, pack: p.pack, text: p.text };
  for (const k of ['by', 'work', 'where', 'tr']) if (p[k]) s[k] = p[k];
  if (pack(p.pack)?.five) s.five = true;
  return s;
}
// "Marcus Aurelius, Meditations IV.17, tr. George Long"
export function attribution(p) {
  if (!p.by) return '';
  const where = p.where ? (/^[\dIVXLC]/.test(p.where) && p.where.length < 14 ? ' ' + p.where : ', ' + p.where) : '';
  return `${p.by}, ${p.work}${where}${p.tr ? `, tr. ${p.tr}` : ''}`;
}

// ---- the prompt of the day
// The packs take turns, one a day, in the order above (only those switched on); within a pack the day picks a
// prompt not yet answered, the same one all day. The pick is kept for the day once made (meta 'dayPrompt'),
// so answering it doesn't move the card on to another; shuffle replaces it.
const dayNumber = (day) => { const [y, m, d] = day.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 864e5); };
function hash(s) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }
export const isOn = (p, prefs) => (prefs?.[p.id] ?? p.on);
export function pickFor(day, { prefs = {}, answered = new Set(), skip = 0 } = {}) {
  const packs = PACKS.filter(p => isOn(p, prefs));
  if (!packs.length) return null;
  const n = dayNumber(day) + skip;
  const pk = packs[((n % packs.length) + packs.length) % packs.length];
  const all = inPack(pk.id), fresh = all.filter(p => !answered.has(p.id));
  const pool = fresh.length ? fresh : all;
  return pool[hash(day + ':' + pk.id + ':' + skip) % pool.length];
}

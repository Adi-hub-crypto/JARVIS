// What a brand-new JARVIS starts with: an empty life, an empty calendar and a short routine.
// The setup screen fills these in, and everything after that is edited from the app.
export const LIFE_TEMPLATE = {
  version: 1,
  setUp: false,
  person: { name: '', short: '', kind: 'student', stage: '', place: '', city: '', mission: '', focus: '' },
  settings: {
    wakeSchool: '07:00', wakeOff: '08:00', leaveHome: '08:15', schoolStart: '09:00', schoolEnd: '17:00', homeBy: '17:45',
    gymSchool: '18:30', gymOff: '10:00', dinner: '20:00', bedtime: '23:00', briefTime: '07:00',
    workDays: [1, 2, 3, 4, 5], watchChats: [],
    // The first four read your Mac, so they stay off until you turn them on in Settings.
    features: { calendar: false, reminders: false, notes: false, messages: false, web: true, background: true },
  },
  goals: [], projects: [], projectGroups: {}, habits: [],
  week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(d => [d, { study: [], gym: '' }])),
  daily: [], weekend: [], lessons: [], gymRules: [], recovery: [],
};

export const EMPTY_CALENDAR = { terms: [], events: [] };

// Times that suit each kind of day; the setup screen starts from these.
export const DAY_PRESETS = {
  student: { wakeSchool: '06:45', wakeOff: '08:00', leaveHome: '07:45', schoolStart: '08:30', schoolEnd: '15:30', homeBy: '16:15', gymSchool: '17:00', gymOff: '10:00', dinner: '19:30', bedtime: '22:30', workDays: [1, 2, 3, 4, 5] },
  work: { wakeSchool: '07:00', wakeOff: '08:00', leaveHome: '08:15', schoolStart: '09:00', schoolEnd: '17:30', homeBy: '18:15', gymSchool: '18:30', gymOff: '10:00', dinner: '20:00', bedtime: '23:00', workDays: [1, 2, 3, 4, 5] },
  other: { wakeSchool: '07:30', wakeOff: '07:30', leaveHome: '09:00', schoolStart: '09:00', schoolEnd: '09:00', homeBy: '09:00', gymSchool: '17:00', gymOff: '10:00', dinner: '19:30', bedtime: '23:00', workDays: [] },
};

export const HABIT_CHOICES = [
  'Sunlight', 'Stretching', 'Walk after meals', '10k steps', 'Meditation', 'Read before bed', 'No phone in bed', 'Blue-light blockers', 'Journal', 'In bed by bedtime',
];

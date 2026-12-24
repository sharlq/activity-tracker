// Shared by the desktop notifier and the live preview. Only these bundled
// illustrations can be selected, regardless of the reminder's text.
export function reminderIcon(text) {
  if (/\b(meds?|medicin\w*|medicat\w*|pills?|vitamins?)\b|دواء|الدواء|حبوب/i.test(text)) return 'pill';
  if (/\b(water|drink|hydrat\w*)\b|ماء|مياه/i.test(text)) return 'drop';
  if (/\b(eyes?|vision)\b|عين/i.test(text)) return 'eye';
  if (/\b(stretch\w*|stand up|walk\w*)\b|تمدد|المشي/i.test(text)) return 'stretch';
  return 'bell';
}

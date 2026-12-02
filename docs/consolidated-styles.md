# סגנונות מאוחדים

על הענף `trial/genre-styles-consolidated` בלבד. הרשימה הישנה נשארת.

בבאקינג טראקס פותחים את בוחר הסגנון. בכל ז'אנר מופיעים קודם הסגנונות הישנים, ואחריהם כותרת **סגנונות מאוחדים**. בוחרים משם כדי להשוות. רגאיי בקבוצה החדשה הוא אותו קובץ כמו הרגאיי הקיים.

# Consolidated styles

This set exists only on `trial/genre-styles-consolidated`. The old list is unchanged.

In Backing Tracks, open the style picker. Each genre lists the old styles first, then a **Consolidated** heading. Pick a style under that heading to A/B it against the old list. Reggae in the new group is the same file as the existing reggae style.

Regenerate the native JSON after editing the patterns:

```bash
node scripts/write-consolidated-styles.mjs
```

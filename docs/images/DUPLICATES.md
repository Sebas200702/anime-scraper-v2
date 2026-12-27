# Repeated pictures (`images:duplicates`)

Sets `duplicate_of` on character, staff and artist images that show a picture
the entity already has. No row is deleted.

```
bun run images:duplicates [--dry] [--limit N]
```

Order: main characters by favourites, voice actors by number of roles
(`staff.favorites` is empty), artists, then the rest.

## Rule

Two images of one entity are the same picture when all hold: pHash distance
<= 10, dHash distance <= 10, mean colour difference of an 8x8 thumbnail <= 16
(0-255), aspect ratio within 4.5 %.

The hero (lowest priority value) stays visible and is the keeper of its
copies, even when a copy is larger. Other groups keep the largest image, then
the lowest priority value. Every copy is compared with its keeper itself.

## Calibration (2026-12-27)

181 pairs from 250 entities and 60 marked pairs nearest the threshold from the
300 most favourited main characters were judged by eye.

- False positives: 0 of 172 accepted pairs seen.
- Closest different pair seen: hash distance 17, colour difference 21.
- Missed: 16 of 128 same-picture pairs in the sample (it over-weights the
  threshold). Weighted to all 7,809 pairs, about 9 in 10 copies are found.
  Strong crops, mirrored or heavily recoloured copies are not detected.

## Cost

587,245 distinct URLs in 165,333 entities; MyAnimeList (376,732) at 5
requests/s bounds the run at about 21 hours. Main characters: about 7 hours;
with voice actors: about 8. Traffic is about 29 GB; images are not stored.

Fingerprints are cached in `.cache/images/duplicates/hashes.jsonl`, so a run
can be stopped and started again. A host answering 429 repeatedly is stopped
for that run.

## Undo

Each run writes `.cache/images/duplicates/<timestamp>/undo-duplicates.sql`,
updated as it goes. A resumed run writes its own file: keep them all.

# Demo avatars

The PNG files in this folder are the photos the demo seed gives to people. One file per
person, round-robin, so every seeded person has a face in the list and in the search.

The faces are DiceBear **Open Peeps** by Pablo Stanley, licensed CC0 1.0. The DiceBear code
that draws them is MIT. See https://www.dicebear.com/licenses.

## Regenerate

The files are not committed by hand; `generate.mjs` makes them. It needs Node 20 or newer
and network access for the packages.

```sh
mkdir -p /tmp/avatar-gen && cd /tmp/avatar-gen
npm init -y >/dev/null && npm pkg set type=module
npm install @dicebear/core@9.4.2 @dicebear/open-peeps@9.4.2 @resvg/resvg-js@2.6.2
node <path-to>/backend/seeding/Avatars/generate.mjs <path-to>/backend/seeding/Avatars
```

The seed is fixed in the script, so a rerun gives the same 48 files. The csproj embeds
`Avatars/*.png`; with no files present the seed writes no photos and reports zero.

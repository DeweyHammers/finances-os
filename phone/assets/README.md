# Phone app: icon and splash sources

The pictures the Android app's launcher icon and splash screen are made from.
They are the app's logo (`resources/icon.svg`) without its rounded tile, on the
app's canvas colour `#0f172a`.

| File | Becomes |
| --- | --- |
| `icon-foreground.svg` | the logo layer of the launcher icon (Android 8+) and the splash icon (Android 12+) |
| `icon-background.svg` | read by the generator; the finished icon uses the solid colour `@color/ic_launcher_background` instead |
| `icon-only.svg` | the plain square / round launcher icons older launchers ask for |
| `splash.svg` | the splash pictures Android 8 – 11 show (12+ draws icon + colour itself) |

After changing one of them:

```
npm run phone:assets
```

That runs `@capacitor/assets` and then `scripts/phone-assets.mjs`' own fix-up
(see the comment at the top of that script). The output lands in
`phone/android/app/src/main/res/` and is committed; `npm run phone:build` only
packs what is there.

The canvas colour is written in four places that must agree: these pictures,
`res/values/colors.xml` (`canvas`), `res/values/ic_launcher_background.xml` and
`backgroundColor` in `capacitor.config.ts`.

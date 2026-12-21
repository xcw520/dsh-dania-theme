# Galgame AI 生图画风与角色预设配置（NovelAI Diffusion V5）

适用于 AnimaVN「AI 生图」插件配置，推荐使用 `nai-diffusion-5-full` 模型，搭配对应角色的立绘作为参考图。

## 一、画风配置

### 画风标签
```text
1.5::game cg,arknights: endfield::,2::girls' frontline 2: exilium,official art::,1.5::blender (medium),detailed skin,photorealistic,game screenshot,photo (medium)::,-2::realistic::,-5::outline::,1::cel shading::, 1::year 2025, ::, -1:: multiple views::, amazing quality,very aesthetic, absurdres, masterpiece, amazing,best quality, 0.8::slightly blurred::, soft lighting, 0.9::tyndall effect::, 0.8::mysterious atmosphere::, 0.9::pink-white lighting::, 0.8::light blue lighting::, oil painting, 0.9::impressionist::, 0.9::artistic::, 0.9::classical beauty::, 0.8::slightly blurred::, nsfw, explicit, amazing quality, very aesthetic, absurdres,2::nsfw::
```

### 画师串
```text
{betabeet},1.3::ame (uten cancel),ryuuforkaf::, 1.3::rella, konya karasue, sushispin::,0.25::artist:akifn,artist:alpha_(alpha91)::, 1.25::yoneyama mai::, 0.3::letdie1414 ::,1.15::dishwasher1910, rolua,aoi tiduru::,1.15::takayanagi katsuya,[wool bl]::
```

### 质量词（Quality Tags）
- `Standard`

### 反向预设（UC Preset）
- `Light`

### 反向 → 另外加的
```text
blurry, lowres, error, film grain, scan artifacts, worst quality, bad quality, jpeg artifacts, very displeasing, chromatic aberration, logo, dated, signature, gigantic breasts, extra digit, fewer digits, cropped, artistic error, dithering, halftone, screentone, too many watermarks, negative space, blank page, dairi, kanon (kurogane knights), 0.5::kou hiyoyo::, tsuda nanafushi, tukiwani, mizuki hitoshi, gaoo (frpjx283), neocoill, awa, onija tarou, yagisaka seto, miuku (marine sapphire), hayashiya zankurou, nameo (judgemasterkou), maru (marg0613), -0.5::ningen mame::, 1.5::anatomical nonsense::, mismatched pupils, glowing eyes, {{{{bad anatomy}}}}, bad perspective, {{{{bad proportions}}}}, {{{{{long neck}}}}}, {{{poorly drawn face}}}, {{{{bad hands}}}}, {{{{bad feet}}}}, {{{extra limbs}}}, {{{missing limbs}}}, {{{{{more than 2 legs}}}}}, sketch, lineart, 0.4::flat color::, 2::multiple views, upscaled, watermark, copyright notice::, speech bubble, ai-generated, ugly, text, {{{adult}}}, colorful, high contrast, overexposure, x-ray, text
```

### 采样参数（更多）
| 参数 | 值 |
|---|---|
| 步数 Steps | `28` |
| 引导 Prompt Guidance | `5.8` |
| 引导重缩放 Guidance Rescale | `0.00` |
| 采样器 Sampler | `Euler Ancestral` |
| 种子 Seed | `随机` |

---

## 二、角色提示词配置

### 1. GPT娘（`gpt`）

**长相**
```text
1girl, adult, very long hair, curly hair, white hair, ahoge, dragon horns, curved horns, white horns, pointy ears, pale purple eyes, hair ornament, white ribbon, white knot hair ornament, tassel earrings, dragon wings, white wings, dragon tail, white scales, tail tip pale purple, tall female, slender, mature female
```

**平时穿的**
```text
white qipao, white dress, sleeveless, mandarin collar, long dress, silver pendant, diamond-shaped pendant, detached sleeves, wide sleeves, frilled sleeves, ribbon knots on sleeves, waist chain, tassels, side slit, thigh strap, white thigh strap, white high heels, ribbon knots on shoes, ankle tassels, white rope knots
```

### 2. Gemini娘（`gemini`）

**长相**
```text
girl, slender, very long hair, wavy hair, curly hair, multicolored hair, gradient hair, blue purple and pink gradient hair, bangs, sidelocks, cat ears, fluffy purple cat ears, four-pointed star hair ornament, heterochromia, pink and gold eyes, fluffy long cat tail, purple gradient tail
```

**平时穿的**
```text
dark purple and white outfit, sleeveless halter top, navel, midriff, choker, four-pointed star motifs, detached sleeves, wide purple sleeves, white frills, dark purple miniskirt, layered skirt, ribbon trim, long flowing coattails, white ankle socks, purple and white platform boots
```

### 3. DeepSeek（`deepseek`）

**长相**
```text
girl, very long hair, wavy hair, curly hair, blue hair, gradient hair, blue and cyan gradient hair, bangs, ahoge, blue eyes, floppy dark blue whale fin ears, small blue ribbons on ears, dark blue whale tail
```

**平时穿的**
```text
maid outfit, white frilled maid headdress, dark blue and white maid dress, black neck ribbon with blue gem brooch, white frilled bodice, cold-shoulder sleeves, long dark blue sleeves with white cuffs, double-breasted corset waist, white frilled apron with small blue whale emblem, layered dark blue skirt with gold embroidery and ribbons, white ruffled underskirt, white stockings, dark blue mary janes
```

### 4. 千问（`qwen`）

**长相**
```text
girl, mature female, slender, very long hair, wavy hair, light blue-purple hair, periwinkle hair, single side braid, bangs, purple-blue eyes, gold tassel earrings
```

**平时穿的**
```text
chinese clothes, hanfu, white and dark blue dress, mandarin collar, frog buttons, blue gem brooch, dark purple-blue wide-sleeved shawl, gold trim, embroidered patterns, blue waist sash, blue ribbon bow, hanging tassels, layered long pleated skirt, white ruffled underskirt, small dark blue pillbox hat with white fur trim and ribbon, white gloves, dark blue ankle-strap high heels with blue gems
```

### 5. Claude（`claude`）

**长相**
```text
girl, mature female, slender, very long hair, wavy hair, orange hair, ginger hair, bangs, sidelocks, amber eyes, orange-brown eyes, orange daisy flower hair ornament, black ribbon hair ornament with gold tassels, gold tassel earrings
```

**平时穿的**
```text
victorian dress, cream white long dress, ruffled high collar, black neck ribbon with orange flower brooch, white capelet with orange flower print, puffed long sleeves, ruffled cuffs, black corset belt with gold buckle, cream black and orange layered skirt, gold floral embroidery, orange sashes, black ribbons with orange flowers and gold tassels, dark brown ankle-strap high heels with orange flowers
```

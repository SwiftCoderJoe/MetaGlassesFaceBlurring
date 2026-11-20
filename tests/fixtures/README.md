# Vision smoke fixtures

These fixtures are a small reproducible integration set, not an independent detector benchmark. Manual face annotations in `annotations.json` were drawn from the source photos before computing matching metrics. They describe visible facial regions rather than hair or entire heads. A match requires IoU >= 0.5; blur coverage is evaluated separately after padding.

| File | Source / preparation | Expected faces |
| --- | --- | --- |
| `astronaut.png` | NASA portrait of Eileen Collins, distributed by scikit-image v0.25.2, unchanged | 1 |
| `crew.png` | NASA STS-31 in-flight portrait, PNG conversion of the original JPEG; dimensions 1041 x 679 | 5 |
| `wide.png` | Resize `crew.png` to 820 x 535; place at (230,90) on a 1280 x 720 solid RGB background #dbe4ef | 5 |
| `no-face.png` | Uniform 640 x 480 RGB background #e5e9ef | 0 |

Sources:

- Portrait bytes: https://raw.githubusercontent.com/scikit-image/scikit-image/v0.25.2/skimage/data/astronaut.png
- Portrait origin and public-domain status: https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut
- Crew article and credit: https://www.nasa.gov/image-article/sts-31-shuttle-crew-poses-photo/
- Crew original JPEG: https://www.nasa.gov/wp-content/uploads/2023/03/s31-12-032.jpg

The wider-scene ground-truth boxes are transformed from the crew annotations by the validation script. It is a scale/aspect-ratio test of the same photo, rather than an additional independent sample. The image tests create an EXIF orientation-6 JPEG in memory and synthetic checkerboards to validate decoding and both blur implementations.

`public/examples/` contains copies of the portrait and crew fixtures for the app's sample buttons. These examples do not imply endorsement by NASA or the people depicted.

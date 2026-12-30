# Models and materials of the 3D mode

Everything here is in the public domain (CC0 1.0), so it may be used, changed and passed on
without naming anybody. We name them anyway. Only add files of which that is true: this
repository is public.

| Files | Made by | From |
| --- | --- | --- |
| `operator.glb` ("SWAT") | Quaternius | https://poly.pizza/m/Btfn3G5Xv4 |
| `smg.glb` | Pichuliru | https://poly.pizza/m/0SC1d2gERM |
| `shotgun.glb` | CreativeTrio | https://poly.pizza/m/CkSFaW2d7m |
| `pistol.glb` (`service_pistol`), `sniper.glb` (`bolt_action_rifle_7_62`), `ammo.glb` (`ammo_box`), `health.glb` (`medical_box`), `lamp.glb` (`industrial_wall_lamp`) | Poly Haven | https://polyhaven.com/a/ and the name |
| `sky_day.webp` (`kloofendal_48d_partly_cloudy_puresky`) | Poly Haven | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky |
| All other `.webp` | Poly Haven | https://polyhaven.com/a/ and the name of the file |

## What was changed

- **Guns** look along +x with the hand on the grip at the origin, at 60 units a metre. They have fewer triangles, and spare parts are left out.
- **The operator** has smoother normals, one mesh for each material, and only the six moves that are used.
- **`<name>.webp`** is the colour, with some of the ambient occlusion in it. The container, the shutter and other tinted metal are grey, so that the map gives them their colour.
- **`<name>_relief.webp`** has the normal's x and y (OpenGL) in red and green, and the roughness in blue.
- **The sky** is the tone-mapped picture, without most of what is below the horizon.
- Models are compressed with meshopt, and all pictures are WebP.

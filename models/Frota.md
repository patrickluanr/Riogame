# Brazilian-market fleet

Open [Frota.blend](Frota.blend) in Blender 4.3. Each collection has one body
and four linked wheels. Use Material Preview for the finish regions. The game
adds the actual paint colour, glass, cabin shading, plates and light emission.

Run `blender -b --factory-startup -P scripts/frota.py` from the project root
to rebuild the scene and packed meshes. Save any manual edits elsewhere first.
The generator overwrites the scene. The first car in the table is the player.
The other rows and a traffic version of the first car populate both parking
and moving traffic. Coordinates use metres and the axles are measured from
the centre of the body. Additions such as mirrors and plate frames extend
outside the nominal envelope.

These are original parametric exterior studies. Dimensions are target values
for the named versions. The shapes, alloys, badges, trim and lamp details
are approximate. The cars share the same meshing system. The cabin uses
view-dependent seat silhouettes. There is no fully modelled interior.

## Visual references

Photos consulted for proportions, glass, lighting and trim include
[GLI](https://commons.wikimedia.org/wiki/File:2022_Volkswagen_Jetta_GLI.jpg),
[Mobi](https://commons.wikimedia.org/wiki/File:Fiat_Mobi_003.jpg),
[Strada](https://commons.wikimedia.org/wiki/File:Fiat_Strada_2020_Volcano_in_Montevideo_(back).jpg),
[Onix](https://commons.wikimedia.org/wiki/File:2022_Chevrolet_Onix_RS_1.0_Turbo.jpg),
[Gol](https://commons.wikimedia.org/wiki/File:VW_Gol_G7_24-06-2023.jpg) and
[Compass](https://commons.wikimedia.org/wiki/File:2018_Jeep_Compass_Latitude_2.4L_front_4.20.19.jpg).
The photos are not packaged in the game.

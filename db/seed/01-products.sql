-- Dummy catalogue: six Australian natives that grow in and around Sydney.
-- Prices are AUD, GST-inclusive, and cover the seedling, planting and two years of aftercare.
-- co2_kg_20y is an indicative figure for the tree after 20 years, not a certified offset.
-- Planting-site wording is placeholder copy until real planting partners are named.
-- Safe to re-run: existing rows are replaced.

INSERT OR REPLACE INTO products
  (id, slug, name, botanical_name, short_description, description_md, price_cents, currency,
   image_key, image_alt, image_credit, attributes, active, sort)
VALUES
(
  'prd_angophora_costata',
  'smooth-barked-apple',
  'Smooth-barked Apple',
  'Angophora costata',
  'Sydney''s sculptural red gum, with bark that turns salmon pink every summer.',
  'The Smooth-barked Apple, also called the Sydney Red Gum, is the tree most people picture when they think of Sydney bushland. Each summer it sheds its bark in patches and the new trunk glows pink, orange and salmon, then fades to soft grey before the cycle starts again. Older trees grow twisted, muscular limbs that seem to lean over sandstone cliffs and harbour foreshores.

In late spring and summer it covers itself in creamy blossom, a feast for bees, rainbow lorikeets and flying foxes. As it ages it forms hollows, which owls, possums and parrots use as nurseries.

**Where it thrives:** sandstone and sandy soils across Sydney, the Central Coast and the Blue Mountains foothills. It is slow to medium in growth and becomes a long-lived giant, so it suits parks, creek lines and bushland restoration rather than small gardens.

**Our planting:** your seedling is planted by our crew on a regeneration site in Greater Sydney, in autumn or spring when the soil is warm and damp. We water it through its first two summers, guard it against rabbits and replace it free if it does not survive.

Plant one for a birthday, a new baby, or a place you want to see greener in fifty years.',
  2900, 'AUD',
  'trees/smooth-barked-apple.jpg',
  'The pink and orange trunk of a Smooth-barked Apple in Sydney bushland',
  NULL,
  '{"mature_height_m":"15-25","growth_rate":"slow to medium","native_region":"Sydney sandstone, NSW and southern Queensland coast","flowering":"cream blossom, November to January","planting_season":"autumn or spring","sun":"full sun","soil":"sandy or sandstone, well drained","wildlife":["bees","rainbow lorikeets","flying foxes","owls","possums"],"co2_kg_20y":280}',
  1, 10
),
(
  'prd_banksia_integrifolia',
  'coast-banksia',
  'Coast Banksia',
  'Banksia integrifolia',
  'A tough seaside tree with golden flower spikes that feed honeyeaters all winter.',
  'The Coast Banksia holds the dunes and headlands of the Sydney coast together. Its roots grip sand, its dark green leaves are silver underneath and it shrugs off salt wind that would scorch most trees. If you have walked a beach track at Manly, Cronulla or Palm Beach, you have walked under one.

From autumn into winter it carries tall, pale yellow flower spikes that drip with nectar. Honeyeaters, wattlebirds, lorikeets and small mammals depend on them when little else is flowering. Afterwards the spikes turn into the grey, knobbly cones that Australian children have collected for generations, and which inspired the Banksia Men of May Gibbs'' *Snugglepot and Cuddlepie*.

**Where it thrives:** coastal sand and light soils, full sun, and exposed sites. It grows quickly for a native, from a seedling to a small tree in a few years, and slowly softens into a rounded canopy.

**Our planting:** your seedling goes into a coastal or near-coastal restoration site in Greater Sydney in autumn or spring. We water it through its first two summers and replace it free if it does not take.

A good first tree: quick to show growth, and loved by birds.',
  2200, 'AUD',
  'trees/coast-banksia.jpg',
  'Pale yellow flower spikes of a Coast Banksia',
  NULL,
  '{"mature_height_m":"5-15","growth_rate":"fast","native_region":"Eastern Australian coast, Queensland to Victoria","flowering":"pale yellow spikes, autumn to winter","planting_season":"autumn or spring","sun":"full sun","soil":"sandy, well drained, salt tolerant","wildlife":["honeyeaters","wattlebirds","lorikeets","sugar gliders"],"co2_kg_20y":150}',
  1, 20
),
(
  'prd_telopea_speciosissima',
  'waratah',
  'Waratah',
  'Telopea speciosissima',
  'The crimson emblem of New South Wales, glowing in the bush every spring.',
  'Nothing else in the Sydney bush looks quite like a Waratah in flower. In spring, each stem is topped with a crimson flower head the size of a fist, ringed by red bracts, packed with nectar and almost too bold to be real. It is the floral emblem of New South Wales, and it grows wild only on the sandstone ridges around Sydney, the Blue Mountains and the south coast.

It is a large shrub or small tree, usually two to four metres tall, with tough, toothed leaves. Honeyeaters and other nectar-feeding birds visit constantly during flowering, and cut stems are prized by florists.

**Where it thrives:** poor, sandy, free-draining soil, with morning sun and some shelter. It dislikes wet feet and heavy fertiliser, and it grows more slowly than most of our other trees. That is why we plant it carefully, on well-drained slopes where wild populations still struggle.

**Our planting:** your seedling is planted in autumn on a suitable sandstone site in Greater Sydney. We water it through its first two summers and replace it free if it does not survive. Expect your first flowers in three to five years.

An honest gift for anyone who loves the Australian bush.',
  3500, 'AUD',
  'trees/waratah.jpg',
  'A crimson Waratah flower head in the Sydney bush',
  NULL,
  '{"mature_height_m":"2-4","growth_rate":"slow","native_region":"Sydney sandstone, Blue Mountains and south coast of NSW","flowering":"crimson flower heads, September to November","planting_season":"autumn","sun":"part to full sun","soil":"sandy, acidic, very well drained","wildlife":["honeyeaters","bees"],"co2_kg_20y":60}',
  1, 30
),
(
  'prd_brachychiton_acerifolius',
  'illawarra-flame-tree',
  'Illawarra Flame Tree',
  'Brachychiton acerifolius',
  'A tall rainforest tree that drops its leaves and bursts into scarlet bells.',
  'Every summer the Illawarra Flame Tree puts on one of the most dramatic shows in the Australian landscape. It sheds most of its glossy leaves, then covers its bare branches in thousands of scarlet, bell-shaped flowers, so the whole canopy looks like it is on fire. In good years you can spot one from a kilometre away.

It comes from the subtropical rainforests of the NSW and Queensland coast and has become a favourite street and park tree in Sydney. Its flowers feed lorikeets, honeyeaters and bees, and its woody seed pods split to reveal bright yellow seeds that birds and bush walkers notice.

**Where it thrives:** deep, moist, fertile soil with full sun to partial shade. It grows quickly when young and eventually becomes a large tree, so give it room. Young trees can be frost-tender.

**Our planting:** your seedling is planted in spring on a parkland or creek-line site in Greater Sydney with room to grow. We water it through its first two summers and replace it free if it does not survive.

A tree for a milestone: it takes a few years to flower, and then it never lets you forget it.',
  3900, 'AUD',
  'trees/illawarra-flame-tree.jpg',
  'An Illawarra Flame Tree covered in scarlet flowers',
  NULL,
  '{"mature_height_m":"10-30","growth_rate":"medium to fast","native_region":"Subtropical rainforest, NSW and Queensland coast","flowering":"scarlet bells, late spring to summer","planting_season":"spring","sun":"full sun to part shade","soil":"deep, moist, fertile","wildlife":["lorikeets","honeyeaters","bees"],"co2_kg_20y":260}',
  1, 40
),
(
  'prd_syzygium_paniculatum',
  'magenta-lilly-pilly',
  'Magenta Lilly Pilly',
  'Syzygium paniculatum',
  'A glossy, bird-friendly tree with fluffy blossom and edible magenta berries.',
  'The Magenta Lilly Pilly is a quiet success story. In the wild it grows only in a few patches of coastal NSW rainforest and is listed as a threatened species, yet it has become one of the most loved garden trees in Australia. Each new shoot flushes bronze and pink, spring brings fluffy white blossom, and in autumn and winter the tree is loaded with bright magenta berries.

The berries are edible, tart and a little like crisp apple, and make good jam and jelly. Birds, including figbirds and silvereyes, strip the branches as soon as they ripen, and flying foxes visit at night.

**Where it thrives:** most soils in sun or part shade, with regular water while it is young. It is dense, tolerates clipping and can be shaped into a hedge, or left to grow into a small tree of five to eight metres.

**Our planting:** each tree is planted in autumn or spring on a protected site in Greater Sydney, helping to rebuild populations of a species that is still scarce in its natural habitat. We water it through its first two summers and replace it free if it does not survive.

The lowest-priced way to give a tree that gives back.',
  1800, 'AUD',
  'trees/magenta-lilly-pilly.jpg',
  'Bright magenta berries on a Magenta Lilly Pilly',
  NULL,
  '{"mature_height_m":"5-8","growth_rate":"medium","native_region":"Coastal rainforest remnants of central and southern NSW","flowering":"fluffy white blossom, spring to early summer","planting_season":"autumn or spring","sun":"full sun to part shade","soil":"most soils, moist and well drained","wildlife":["figbirds","silvereyes","flying foxes","native bees"],"co2_kg_20y":110}',
  1, 50
),
(
  'prd_ficus_rubiginosa',
  'port-jackson-fig',
  'Port Jackson Fig',
  'Ficus rubiginosa',
  'A great spreading shade tree that clings to sandstone and feeds the whole bush.',
  'The Port Jackson Fig is one of the toughest trees in Sydney. It sprouts in cracks in sandstone cliffs, sends roots hunting down towards soil and grows into a broad, dark canopy that shades the ground beneath it. Its leaves are leathery and rust-coloured underneath, which is where its other name, the Rusty Fig, comes from.

Its small figs ripen through the year, and almost everything eats them: parrots, figbirds, bowerbirds, bats and possums. Because it fruits so reliably, it is one of the most important food trees in the eastern Australian bush.

**Where it thrives:** almost anywhere in Sydney with room above and below ground. The roots are strong and spreading, so we plant it in parks, creek lines and bushland rather than near houses, drains or pools. It is slow to medium in growth and can live for hundreds of years.

**Our planting:** your seedling goes into a parkland or restoration site in Greater Sydney in autumn or spring. We water it through its first two summers and replace it free if it does not survive.

A tree for a legacy gift: your grandchildren''s grandchildren will sit under it.',
  4500, 'AUD',
  'trees/port-jackson-fig.jpg',
  'The spreading canopy of a Port Jackson Fig',
  NULL,
  '{"mature_height_m":"10-30","growth_rate":"slow to medium","native_region":"Eastern Australia, from Queensland to Victoria, including Sydney sandstone","flowering":"small figs ripening through the year","planting_season":"autumn or spring","sun":"full sun to part shade","soil":"most soils, including rock crevices","wildlife":["figbirds","bowerbirds","parrots","flying foxes","possums"],"co2_kg_20y":340}',
  1, 60
);

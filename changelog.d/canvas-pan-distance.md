### Fixed

- Canvas: panning with a trackpad or wheel moves the canvas exactly as far as you scroll, at every zoom level, as a web page does. Before, it ran away when zoomed out and crawled when zoomed in. At 100% zoom panning is therefore twice as fast as in 0.7.0; at 50% zoom the speed is unchanged. The Space archive replay pans the same way.

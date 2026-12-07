
from PIL import Image
from pathlib import Path


def resize_icons(
    source_path,
    sizes=(256, 128, 48, 32, 16),
    output_dir=None,
    name=None,
    create_ico=True,
    ico_sizes=(16, 32, 48, 64, 128, 256)
):
    source = Path(source_path)

    if not source.is_file():
        raise FileNotFoundError(source)

    output_dir = (
        Path(output_dir)
        if output_dir is not None
        else source.parent
    )

    output_dir.mkdir(parents=True, exist_ok=True)

    name = name or source.stem

    with Image.open(source) as image:
        image = image.convert("RGBA")

        if image.width != image.height:
            raise ValueError("Source image must be square.")

        for size in sizes:
            if not isinstance(size, int) or size <= 0:
                raise ValueError(f"Invalid size: {size}")

            resized = image.resize(
                (size, size),
                Image.Resampling.LANCZOS
            )

            output = output_dir / f"{name}{size}.png"
            resized.save(output, "PNG")

            print(f"Created: {output}")

        if create_ico:
            ico_sizes = tuple(sorted(set(ico_sizes)))

            if not ico_sizes or any(
                not isinstance(size, int) or size <= 0
                for size in ico_sizes
            ):
                raise ValueError("Invalid ICO sizes.")

            max_size = max(ico_sizes)

            ico = image.resize(
                (max_size, max_size),
                Image.Resampling.LANCZOS
            )

            output = output_dir / f"{name}.ico"

            ico.save(
                output,
                format="ICO",
                sizes=[(size, size) for size in ico_sizes]
            )

            print(f"Created: {output}")

    print("All done!")

"""Train a DINOv2 segmentation candidate and evaluate the independent holdout."""
from common import parser, prepare, report
from dataset_layout import load_dataset
from dino_tasks import train_dino
from dino import Encoder, pixel_input, torch_device, window_tiles
import numpy as np


def main():
    cli = parser(detect=False)
    cli.add_argument("--architecture", choices=("dinov2-large","dinov2-base"), default="dinov2-large")
    cli.add_argument("--adaptation", choices=("frozen","last-block"), default="frozen")
    args = cli.parse_args()
    prepare(args)
    partitions = load_dataset(args.dataset, args.task)
    metrics = train_dino({"seed":args.seed, "epochs":args.epochs, "architecture":args.architecture,
                          "adaptation":args.adaptation, "batch_size":args.batch_size, "lr":args.lr}, args.dataset.resolve().parent, args.output, partitions)
    tiles = [next(window_tiles(row[1]))[-1] for row in partitions["test"][:3]]
    probes = {"rgb": np.concatenate([pixel_input(tile).numpy() for tile in tiles])}
    if not metrics["encoderIntegrated"]:
        with Encoder(metrics["architecture"], torch_device(), prefer_directml=True) as encoder:
            probes["tokens"] = np.concatenate([encoder.features(tile).numpy() for tile in tiles])
    np.savez_compressed(args.output / "holdout-inputs.npz", **probes)
    report(args, metrics)


if __name__ == "__main__":
    main()

"""Train a single-class RF-DETR Small candidate and evaluate the independent holdout."""
from common import parser, prepare, report
from dataset_layout import load_dataset
from detection import detector_input, tiles, train_samples
import numpy as np


def main():
    args = parser(detect=True).parse_args()
    prepare(args)
    parts = load_dataset(args.dataset, args.task)
    result = train_samples([row for rows in parts.values() for row in rows], args.output,
                           epochs=args.epochs, seed=args.seed, batch_size=args.batch_size, lr=args.lr)
    probes = [detector_input(next(tiles(row[1]))[-1]) for row in parts["test"][:3]]
    np.savez_compressed(args.output / "holdout-inputs.npz", pixels=np.concatenate(probes))
    report(args,result)


if __name__ == "__main__":
    main()

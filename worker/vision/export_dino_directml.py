"""Build a static ONNX encoder from verified DINOv2 weights on Windows."""
import argparse
from pathlib import Path


def trace(name, output):
    import torch
    from timm.layers import resample_abs_pos_embed
    from dino import Encoder

    torch.set_num_threads(4)
    with Encoder(name, torch.device("cpu")) as source:
        backbone = source.encoder
        for block in backbone.blocks:
            block.attn.fused_attn = False

        class FrozenGraph(torch.nn.Module):
            def __init__(self):
                super().__init__()
                self.backbone = backbone
                position = resample_abs_pos_embed(backbone.pos_embed.detach(), (36, 36),
                    old_size=backbone.patch_embed.grid_size, num_prefix_tokens=backbone.num_prefix_tokens)
                self.register_buffer("position", position)

            def forward(self, rgb):
                patches = self.backbone.patch_embed(rgb).reshape(1, 1296, source.channels)
                tokens = torch.cat([self.backbone.cls_token, patches], dim=1) + self.position
                tokens = self.backbone.norm(self.backbone.blocks(self.backbone.norm_pre(tokens)))
                return tokens[:, 1:].transpose(1, 2).reshape(1, source.channels, 36, 36).float()

        example = torch.zeros((1, 3, 504, 504), dtype=torch.float32)
        torch.onnx.export(FrozenGraph().eval(), example, str(output), opset_version=17, do_constant_folding=False,
                          input_names=["normalized_rgb"], output_names=["tokens"], dynamo=False)


def convert(source, output):
    import onnx
    from onnxconverter_common.float16 import convert_float_to_float16

    graph = convert_float_to_float16(onnx.load(source), disable_shape_infer=True)
    # PyTorch's explicit Cast makes the embedding output float32.
    graph.graph.output[0].type.tensor_type.elem_type = onnx.TensorProto.FLOAT
    onnx.save(graph, output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="phase", required=True)
    make = commands.add_parser("trace")
    make.add_argument("backbone", choices=["dinov2-large", "dinov2-base"])
    make.add_argument("output", type=Path)
    cast = commands.add_parser("convert")
    cast.add_argument("source", type=Path)
    cast.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.phase == "trace":
        trace(args.backbone, args.output)
    else:
        convert(args.source, args.output)

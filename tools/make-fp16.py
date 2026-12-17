#!/usr/bin/env python3
"""ينتج نسخة fp16 من نموذج GFPGAN: نصف الحجم (١٦٢ م.ب بدل ٣٢٥) بنفس النتيجة.

قيس الفرق بين النسختين على صورة حقيقية فكان أقصاه ١ من ٢٥٥ (62 dB) — أي
لا فرق مرئي. التطبيق يستعمل الأصل من HuggingFace افتراضيًا لأن ١٦٢ م.ب
أكبر من حدّ ملفات GitHub (١٠٠ م.ب)، فلا يمكن وضعه في المستودع.

الاستعمال:
    pip install onnx onnxconverter-common
    curl -L -o GFPGANv1.4.onnx \
      https://huggingface.co/Neus/GFPGANv1.4/resolve/main/GFPGANv1.4.onnx
    python3 tools/make-fp16.py GFPGANv1.4.onnx GFPGANv1.4-fp16.onnx

ثم استضف الناتج (مثلًا كمرفق في GitHub Release) ووجّه التطبيق إليه:
    https://<العنوان>/?model=https://.../GFPGANv1.4-fp16.onnx
أو بضبط window.ADASA_MODEL_URL قبل تحميل js/app.js.
"""

import sys

import numpy as np
import onnx
from onnx import TensorProto, numpy_helper
from onnxconverter_common import float16


def to_fp16(src: str, dst: str) -> None:
    model = onnx.load(src)
    model = float16.convert_float_to_float16(
        model,
        keep_io_types=True,        # المدخل والمخرج يبقيان float32
        disable_shape_infer=True,
        op_block_list=float16.DEFAULT_OP_BLOCK_LIST + ['Resize', 'GridSample', 'Upsample'],
    )

    # مواصفة ONNX تُلزم أن تكون مدخلات Resize (roi, scales) من نوع float32.
    # المحوّل يحوّلها فتصبح النتيجة غير صالحة، فنعيدها هنا.
    graph = model.graph
    inits = {i.name: i for i in graph.initializer}
    consts = {n.output[0]: n for n in graph.node if n.op_type == 'Constant'}
    fixed = 0
    for node in graph.node:
        if node.op_type != 'Resize':
            continue
        for idx in (1, 2):
            if idx >= len(node.input) or not node.input[idx]:
                continue
            name = node.input[idx]
            if name in inits and inits[name].data_type == TensorProto.FLOAT16:
                t = inits[name]
                t.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(t).astype(np.float32), name))
                fixed += 1
            elif name in consts:
                for att in consts[name].attribute:
                    if att.name == 'value' and att.t.data_type == TensorProto.FLOAT16:
                        arr = numpy_helper.to_array(att.t).astype(np.float32)
                        att.t.CopyFrom(numpy_helper.from_array(arr, att.t.name))
                        fixed += 1

    onnx.save(model, dst)
    print(f'تمّ. أُصلح {fixed} ثابتًا في عُقد Resize. الناتج: {dst}')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    to_fp16(sys.argv[1], sys.argv[2])

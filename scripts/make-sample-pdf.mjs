/* 生成一个两页的示例 PDF，放进 demo-notes 用来测试阅读器、文本层选取和划线。
   纯手写 PDF 结构，不依赖任何库。跑法：node scripts/make-sample-pdf.mjs */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outFile = path.join(root, 'demo-notes', '样例论文.pdf')

function esc(text) {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
}

function contentStream(title, lines) {
  const out = []
  out.push('BT', '/F2 20 Tf', '72 760 Td', `(${esc(title)}) Tj`, 'ET')
  let y = 720
  for (const line of lines) {
    const isHead = line.startsWith('# ')
    const text = isHead ? line.slice(2) : line
    if (!text) {
      y -= 10
      continue
    }
    out.push('BT', isHead ? '/F2 14 Tf' : '/F1 11.5 Tf', `72 ${y} Td`, `(${esc(text)}) Tj`, 'ET')
    y -= isHead ? 26 : 19
  }
  return out.join('\n')
}

const page1 = contentStream('Attention Is All You Need', [
  '# Abstract',
  'The dominant sequence transduction models are based on complex recurrent or',
  'convolutional neural networks that include an encoder and a decoder. The best',
  'performing models also connect the encoder and decoder through an attention',
  'mechanism. We propose a new simple network architecture, the Transformer,',
  'based solely on attention mechanisms, dispensing with recurrence and convolutions',
  'entirely. Experiments on two machine translation tasks show these models to be',
  'superior in quality while being more parallelizable and requiring significantly',
  'less time to train.',
  '',
  '# 1 Introduction',
  'Recurrent neural networks, long short-term memory and gated recurrent neural',
  'networks in particular, have been firmly established as state of the art approaches',
  'in sequence modeling and transduction problems such as language modeling and',
  'machine translation. Numerous efforts have since continued to push the boundaries',
  'of recurrent language models and encoder-decoder architectures.',
  '',
  'Recurrent models typically factor computation along the symbol positions of the',
  'input and output sequences. Aligning the positions to steps in computation time,',
  'they generate a sequence of hidden states h_t, as a function of the previous',
  'hidden state h_{t-1} and the input for position t.',
])

const page2 = contentStream('3 Model Architecture', [
  '# 3.1 Encoder and Decoder Stacks',
  'Encoder: The encoder is composed of a stack of N = 6 identical layers. Each layer',
  'has two sub-layers. The first is a multi-head self-attention mechanism, and the',
  'second is a simple, position-wise fully connected feed-forward network.',
  '',
  'Decoder: The decoder is also composed of a stack of N = 6 identical layers. In',
  'addition to the two sub-layers in each encoder layer, the decoder inserts a third',
  'sub-layer, which performs multi-head attention over the output of the encoder',
  'stack.',
  '',
  '# 3.2 Attention',
  'An attention function can be described as mapping a query and a set of key-value',
  'pairs to an output, where the query, keys, values, and output are all vectors.',
  'The output is computed as a weighted sum of the values, where the weight assigned',
  'to each value is computed by a compatibility function of the query with the',
  'corresponding key.',
  '',
  'Scaled Dot-Product Attention: We call our particular attention Scaled Dot-Product',
  'Attention. The input consists of queries and keys of dimension d_k, and values of',
  'dimension d_v. We compute the dot products of the query with all keys, divide each',
  'by the square root of d_k, and apply a softmax function to obtain the weights on',
  'the values.',
])

// 固定对象编号：1 Catalog / 2 Pages / 3 F1 / 4 F2 / 5 Content1 / 6 Content2 / 7 Page1 / 8 Page2
const objects = []
objects[1] = '<< /Type /Catalog /Pages 2 0 R >>'
objects[2] = '<< /Type /Pages /Kids [7 0 R 8 0 R] /Count 2 >>'
objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
objects[5] = `<< /Length ${Buffer.byteLength(page1, 'latin1')} >>\nstream\n${page1}\nendstream`
objects[6] = `<< /Length ${Buffer.byteLength(page2, 'latin1')} >>\nstream\n${page2}\nendstream`
const resources = '<< /Font << /F1 3 0 R /F2 4 0 R >> >>'
objects[7] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents 5 0 R >>`
objects[8] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources ${resources} /Contents 6 0 R >>`

let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'
const offsets = []
for (let i = 1; i < objects.length; i++) {
  offsets[i] = Buffer.byteLength(pdf, 'latin1')
  pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`
}
const xrefOffset = Buffer.byteLength(pdf, 'latin1')
pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`
for (let i = 1; i < objects.length; i++) {
  pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
}
pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`

fs.mkdirSync(path.dirname(outFile), { recursive: true })
fs.writeFileSync(outFile, Buffer.from(pdf, 'latin1'))
console.log('written', outFile, fs.statSync(outFile).size, 'bytes')

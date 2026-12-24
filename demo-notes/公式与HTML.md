---
title: 公式与 HTML 渲染
tags: [演示, 渲染]
---

# 公式与 HTML

## 块级公式（Typora 风格）

激活函数：

$$
t=e^{z^{[l]}} \\
a^{[l]} = \frac{e^{z^{[l]}}}{\sum_{j=1}^{n^{[l]}}t_j},
$$

多行对齐：

$$
\begin{aligned}
\nabla_\theta J(\theta) &= \frac{1}{m}\sum_{i=1}^{m}\left(h_\theta(x^{(i)}) - y^{(i)}\right)x^{(i)} \\
\theta &:= \theta - \alpha \nabla_\theta J(\theta)
\end{aligned}
$$

行内公式：$\alpha$ 是学习率，$e^{x}$ 是指数函数，复杂度 $O(n\log n)$。价格写法 $5 到 $10 不会被误判成公式。

## 内联 HTML

<details>
<summary>点我展开（details 折叠）</summary>

这里是折叠起来的内容，支持标题、段落、图片等 HTML 元素。

</details>

<center>居中的一行文字（center 标签）</center>

一段文字里夹着 <u>下划线</u>、<mark>高亮</mark>、H<sub>2</sub>O 和 E=mc<sup>2</sup>，还有 <kbd>Ctrl</kbd> + <kbd>K</kbd>。

换行测试：第一行<br>第二行

<img src="assets/demo.svg" width="180" alt="示例图片" />

<font color="#d64545">红色文字（font 标签）</font>

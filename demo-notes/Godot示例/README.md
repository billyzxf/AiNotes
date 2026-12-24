# Godot 文件阅读示例

这个目录放了一对典型的 Godot 引擎文本文件，用来核对 AiNotes 对它们的阅读与高亮：

- `scripts/player.gd`：GDScript 2.0 脚本（`extends` / `class_name` / `@export` / `func` / 类型标注 / 注释）
- `scenes/main.tscn`：Godot 4 场景文本（`[gd_scene]`、`[ext_resource]`、`[sub_resource]`、`[node]`，属性与 `Vector2` / `Color` / `ExtResource` / `SubResource`）

除了这两个，`.tres`（资源）、`.godot`（项目配置）、`.import`（导入元数据）、`.gdshader`（着色器）也会按代码文件打开，打开后可以正常编辑、自动保存。

extends CharacterBody2D
class_name Player

## 玩家控制器：支持左右移动与跳跃
@export var move_speed: float = 320.0
@export var jump_velocity: float = -520.0

const GRAVITY := 1400.0

var coyote_time: float = 0.12
var _was_on_floor := false

func _ready() -> void:
	# 初始化朝向
	var facing := 1
	var start_pos := Vector2(120, 360)
	position = start_pos

func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity.y += GRAVITY * delta
	elif Input.is_action_just_pressed("jump"):
		velocity.y = jump_velocity
	var axis := Input.get_axis("move_left", "move_right")
	velocity.x = axis * move_speed
	move_and_slide()

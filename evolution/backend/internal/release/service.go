// Package release 对独立保留题的回放结果执行发布约束。
package release

// Metrics 对照相同题集的覆盖、错误和延迟。
type Metrics struct {
	Covered     int `json:"covered"`     // 命中证据数
	Elapsed     int `json:"elapsed"`     // 耗时毫秒
	Cases       int `json:"cases"`       // 评估记录数
	Unsupported int `json:"unsupported"` // 错误断言或越权
}

// Improved 不允许用提速抵扣证据损失。
func Improved(a, b Metrics) bool {
	if a.Cases <= 0 || a.Cases != b.Cases || b.Unsupported != 0 || b.Covered < a.Covered || b.Covered > b.Cases || b.Elapsed < 0 {
		return false
	}
	return b.Covered > a.Covered || (b.Covered > 0 && b.Elapsed < a.Elapsed)
}

// Allowed 只能沿经过回放和灰度的方向前进。
func Allowed(from, to string) bool {
	steps := map[string]string{"candidate": "validated", "validated": "shadow", "shadow": "active", "active": "rolled_back"}
	return to != "" && steps[from] == to
}

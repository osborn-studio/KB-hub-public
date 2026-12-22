"""Presentation wording; stored OWL provenance and synthetic flags stay intact."""
def display_text(value):
    value=str(value)
    for old,new in [('模拟数据','演示数据'),('模拟发生数','演示发生数'),('是否模拟','是否为演示数据'),
                    ('模拟所得税','所得税测算'),('模拟测算','测算')]:
        value=value.replace(old,new)
    return value.replace('模拟','')

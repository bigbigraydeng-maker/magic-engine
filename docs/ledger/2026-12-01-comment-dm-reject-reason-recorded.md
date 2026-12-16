---
id: 2026-12-01-comment-dm-reject-reason-recorded
title: 脸书留言私信被 Meta 拒收时，把 Meta 给的完整说明和被拒那条私信的字数一起记下来
status: done
owner: agent
decided_on: 2026-12-01
source: session:5fbfc52b
verify_by: 2026-12-08
verify_how: 只读。改动上线后，查 social_comment_engagements 里新出现的、error_message 以 dm 开头的行：结尾应带「text 多少 chars」；Meta 给了更多说明的，行里应出现 user_title、user_msg、data 或 trace 字样。有这样的行，就据此写明被拒是这位留言人收不了私信，还是这条私信内容被拒，并写出带价格的私信发成几条、被拒几条。到期没有新的被拒行，写明没有样本、判不了，不算成
done_on: 2026-12-01
done_ref: pr:4043
last_checked: 2026-12-11
check_note: 判不了（没有样本）：改动 12-01 合并后没有新的 dm 开头被拒行；库里唯一一条被拒是合并前留下的。命令：social_comment_engagements where error_message like dm%
---
PM 12-01 晚回「记原因」。起因：打开当晚第一条带价格的私信被 Meta 拒收，库里只存了一句「参数无效」，官方错误码表查不到那个编号，分不清是留言人收不了私信还是内容被拒。
改动只动「记什么」：原来只留状态码、错误编号和报错的前 200 字，现在 Meta 回了几样说明就多记几样，每样有长度上限，访问凭据照旧抹掉；再记上被拒那条私信有多少字。
不改发给客人的任何内容，不改什么时候发、发给谁，不加数据库列。别的客户没开这个功能，行为不变。
当场试跑做不了：要等真实的一次拒收才看得到效果，所以用假网络把 Meta 的拒收回执喂给真函数测过；真实效果按上面的判据到期核。

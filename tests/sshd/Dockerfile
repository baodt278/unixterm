# SSH server để kiểm thử: tài khoản demo/demo123, một trang web ở 127.0.0.1:8000, file big.bin 40 MB.
FROM alpine:3
RUN apk add --no-cache openssh bash python3 \
 && ssh-keygen -A \
 && adduser -D -s /bin/bash demo && echo 'demo:demo123' | chpasswd \
 && printf 'PasswordAuthentication yes\nAllowTcpForwarding yes\nSubsystem sftp internal-sftp\n' > /etc/ssh/sshd_config \
 && mkdir -p /home/demo/project/src && head -c 40000000 /dev/urandom > /home/demo/big.bin && chown -R demo /home/demo
CMD ["sh", "-c", "python3 -m http.server 8000 -b 127.0.0.1 -d /srv & exec /usr/sbin/sshd -D -e"]

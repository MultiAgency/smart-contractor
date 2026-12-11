# check=skip=FromPlatformFlagConstDisallowed
FROM --platform=linux/amd64 python:3.12-slim
RUN pip install --no-cache-dir \
      'memory-kernel[build] @ https://github.com/Bonfires-ai/memory-kernel/archive/ec2c3fd879035fbe4d311ff79009dd4c1387a0d2.tar.gz' \
      'en_core_web_sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl' \
 && mk setup --data-dir /data --component fcg-go --component fcg-image --component wordnet
ENV MK_TURN_SPACY_MODEL=en_core_web_sm
COPY catalogue.json grammar.json serve.py /bonfire/
EXPOSE 8740
CMD ["python", "/bonfire/serve.py"]
